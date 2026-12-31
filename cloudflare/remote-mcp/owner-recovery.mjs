// The script catalog serves the latest upload even when traffic has not
// moved. Check each version through both provider APIs and fail on drift.
import {hash} from "../stage-candidate.mjs";
import {retainedSources} from "../retained-release.mjs";
import {verifyBindings} from "../deploy.mjs";
import {deployedVersion,query} from "../provision.mjs";

function check(ok){
  if(!ok)throw Error("Owner recovery proof failed. Keep planning writes paused.");
}

async function versionProof(api,root,worker,version,access){
  const {id,number,tag,digest}=version;
  const [record,value]=await Promise.all([
    api(root+"/versions/"+id),api("/workers/workers/"+worker+"/versions/"+id+"?include=modules")
  ]);
  check(record.id===id&&value.id===id&&record.number===number&&value.number===number&&
    record.resources?.script?.etag===tag&&record.resources.script_runtime?.compatibility_date==="2026-08-01"&&
    value.compatibility_date==="2026-08-01"&&value.main_module==="worker.mjs"&&value.modules?.length===1);
  const file=value.modules[0];
  check(file.name===value.main_module&&file.content_type==="application/javascript+module"&&
    typeof file.content_base64==="string"&&file.content_base64.length>0);
  const bytes=Buffer.from(file.content_base64,"base64");
  check(bytes.toString("base64")===file.content_base64&&hash(bytes)===digest);
  access(record.resources.bindings,digest);
  access(value.bindings,digest);
  return record.resources.bindings;
}

function history(deployments,{original,baseline,staged}){
  const depth=deployments.findIndex(d=>d.id===original);
  check(depth>=0&&depth<=2);
  for(let i=0;i<=depth;i++){
    const row=deployments[depth-i],parts=row.versions;
    check(typeof row.id==="string"&&row.id.length>0);
    check(parts?.length===1&&parts[0].percentage===100&&parts[0].version_id===(i===1?staged:baseline).id);
  }
  return depth;
}

export async function ownerProof(api,target,pins,access){
  const {baseline,staged}=pins,root="/workers/scripts/"+target.worker;
  const worker=await api("/workers/workers/"+target.worker);
  check(worker.name===target.worker&&hash(worker.id)===pins.identity);
  const list=await api(root+"/versions?per_page=100");
  check(list.items?.[0]?.id===staged.id&&list.items[1]?.id===baseline.id);
  const start=await api(root+"/deployments?per_page=100");
  const depth=history(start.deployments,pins);
  const live=depth===1?staged:baseline;
  const [,bindings,bytes]=await Promise.all([versionProof(api,root,worker.id,baseline,access),
    versionProof(api,root,worker.id,staged,access),api(root,{binary:true})]);
  retainedSources(bytes,{"worker.mjs":staged.digest});
  const end=await api(root+"/deployments?per_page=100");
  check(history(end.deployments,pins)===depth&&start.deployments[0].id===end.deployments[0].id);
  check(await deployedVersion(api,target)===live.id);
  return {live:live.id,depth,bindings};
}

// Return only a boolean from each storage pair. Missing or malformed plans
// cannot establish that the old writer is safe.
export async function rollbackSafe(api,bindings){
  const sql=`SELECT EXISTS(SELECT 1 FROM projects) AND NOT EXISTS(SELECT 1 FROM projects p
    WHERE json_type(p.document,'$.tasks') IS NOT 'array' OR EXISTS(
      SELECT 1 FROM json_each(p.document,'$.tasks') t WHERE t.type!='object'
        OR json_type(t.value,'$.priority') IS NOT NULL
        OR json_type(t.value,'$.retired') IS NOT NULL
        OR json_type(t.value,'$.retirementHistory') IS NOT NULL)) AS safe`;
  const stores=["DB","PORTAL_DB"].map(name=>bindings.find(b=>b.name===name&&b.type==="d1")?.id);
  check(stores.every(Boolean)&&stores[0]!==stores[1]);
  for(const id of stores){
    const result=await query(api,id,sql);
    check(result.length===1&&result[0].safe===1);
  }
}

export async function stagedOwner(proof,config,pins){
  const {live,depth,bindings}=await proof();
  check(live===pins.baseline.id&&depth===0&&config.compatibility_date==="2026-08-01"&&config.main_module==="worker.mjs");
  verifyBindings(bindings,config.bindings);
  return pins.staged.id;
}
