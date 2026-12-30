// Compare private data inside the operator. Persist only fingerprints.
import {pilot} from "./account.mjs";
import {signature} from "./client-access.mjs";
import {permissions} from "./recovery-access.mjs";
import {inventory,verifyFiles} from "./recovery-files.mjs";
import {verifyRecoveryCustody} from "./recovery-custody.mjs";
import {relationshipTables} from "./relationships-inventory.mjs";
import {checksum,fileKey} from "./storage.mjs";

// Independently retained JSON may be serialized in another key order.
function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==="object")return Object.fromEntries(
    Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}

export const evidenceHash=value=>signature(canonical(value));

const sha=/^[a-f0-9]{64}$/;
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const readBytes=async(files,key)=>{
  const object=await files.get(key);
  return object?new Uint8Array(await object.arrayBuffer()):null;
};

export async function readPoint({registration:reg,FILES},point){
  if(!uuid.test(point?.id)||!sha.test(point.hash))throw Error("Invalid checkpoint");
  const raw=await readBytes(FILES,"recovery/v1/runs/"+point.id+".json");
  if(!raw||await checksum(raw)!==point.hash)throw Error("Checkpoint unavailable or changed");
  const {id,scope,bookmark,target}=JSON.parse(new TextDecoder().decode(raw));
  const identity=JSON.stringify([reg.account,reg.uuid,reg.bucket,reg.created]);
  if(id!==point.id||scope!==identity||typeof bookmark!=="string"||!bookmark||
      !target?.projects?.length||!Array.isArray(target.files))throw Error("Checkpoint scope differs");
  return target;
}

export async function verifyPointFiles(FILES,target){
  const read=key=>readBytes(FILES,key);
  await verifyFiles({read},target.files);
  const archived=target.files.map(file=>({...file,key:"recovery/v1/files/"+file.digest}));
  await verifyFiles({read},archived);
}

export async function verifySource(context,custody,version){
  const {expected,approval}=custody;
  const {query,FILES}=context;
  const copy=await verifyRecoveryCustody(custody);
  const target=await readPoint(context,approval.point);
  const {project,record,digest}=expected;
  const [plan]=await query("SELECT document,revision FROM projects WHERE slug=? AND client IN ('rudi','rudi-online')",[project]);
  const entry=target.projects.find(p=>p.slug===project);
  const file=target.files.find(f=>f.key===fileKey(project,digest)&&f.digest===digest);
  if(!plan||!entry||entry.revision!==plan.revision||entry.hash!==await checksum(new TextEncoder().encode(plan.document))||
      !file||file.size!==null&&file.size!==copy.bytes||target.relationships)
    throw Error("Expected original legacy checkpoint and record");
  const items=JSON.parse(plan.document).library?.items?.filter(item=>item.id===record);
  if(items?.length!==1||!items[0].filename||items[0].digest!==copy.digest)
    throw Error("Approved library record differs");
  if(version===0&&evidenceHash(await inventory(query))!==evidenceHash(target))throw Error("Stale recovery point");
  await verifyPointFiles(FILES,target);
  return evidenceHash([expected,approval.point,copy.bytes]);
}

// permissions() rejects unknown tables. Fingerprint every legacy row, including
// inactive grants and audit rows. Never relax ordinary recovery at version one.
export async function legacyFingerprint({query,owner,slugs}){
  const {tables}=await permissions(query);
  const pilotOwner=await query("SELECT 1 FROM projects p JOIN members m ON m.project=p.slug "+
    "WHERE p.slug=? AND p.client='rudi' AND p.active=1 AND m.role='owner' AND m.enabled=1 AND m.email=?",
    [pilot.slug,owner]);
  if(pilotOwner.length!==1)throw Error("Original Workspace owner unavailable");
  const hashes=[];
  for(const name of tables){
    if(relationshipTables.includes(name))continue;
    if(!/^[a-z_]+$/.test(name))throw Error("Unexpected application table");
    const rows=await query("SELECT * FROM "+name);
    if(name==="projects"){
      // Match the release inventory. Online-only plans are independently
      // created, but their rows still contribute to the legacy fingerprint.
      const actual=rows.filter(row=>row.client===pilot.client).map(row=>row.slug).sort();
      if(actual.length!==slugs.length||actual.some((slug,i)=>slug!==slugs[i]))
        throw Error("Registered projects differ from the database");
    }
    hashes.push([name,rows.map(row=>evidenceHash(row)).sort()]);
  }
  return signature(hashes);
}

export async function verifyDisabled(query,version){
  if(version>0){
    const settings=await query("SELECT organization,enabled,opportunities FROM relationship_settings");
    if(settings.length!==1||settings[0].organization!=="rudi"||
        settings[0].enabled!==0||settings[0].opportunities!==0)throw Error("Expected disabled installation");
  }
  if(version===2){
    for(const name of ["relationship_events","relationship_records","relationship_receipts"]){
      if((await query("SELECT 1 FROM "+name+" LIMIT 1")).length)throw Error("Unexpected Relationships data");
    }
  }
}
