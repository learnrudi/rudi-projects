// Operator only. Release and recovery read the same identity, settings and
// schema evidence. Neither path installs a missing table or activates a feature.
import {signature} from "./client-access.mjs";
import {inspectD1SchemaStatus,recoverySchemaReady} from "./schema-upgrades.mjs";
import {validId} from "./workspace-clients.mjs";

export const relationshipTables=["relationship_settings","relationship_migrations",
  "relationship_records","relationship_events","relationship_receipts"];

async function partition(run,names,client,unseeded){
  const partitions=await run("SELECT DISTINCT client FROM projects");
  if(!partitions.length&&!(unseeded&&names.has("client_workspace_identity")))throw Error("Missing project partition");
  if(names.has("client_workspace_identity")){
    const rows=await run("SELECT singleton,organization,client FROM client_workspace_identity LIMIT 2");
    const row=rows[0];
    if(rows.length!==1||row.singleton!==1||!validId(row.organization)||!row.client||
      row.client==="rudi"||row.client==="rudi-online"||client&&client!==row.client||
      partitions.some(p=>p.client!==row.client))throw Error("Unexpected client workspace identity");
    return {organization:row.organization,client:row.client};
  }
  if(client&&client!=="rudi"||partitions.some(p=>!["rudi","rudi-online"].includes(p.client)))
    throw Error("Missing client workspace identity");
  return {organization:"rudi",client:"rudi"};
}

export function d1Receipt(owner,state){
  if(!state.version)return;
  return {owner:signature(owner),version:state.version,
    applied:state.applied.map(({id,checksum,appliedAt,outcome})=>({id,checksum,appliedAt,outcome}))};
}

export async function workspaceSchemaEvidence(run,tables,client,unseeded=false){
  const names=new Set(tables.map(row=>row.name));
  const present=[...names].filter(n=>n.toLowerCase().startsWith("relationship_"));
  // A stray trigger or view can predate the first table. Never treat that
  // namespace as an untouched legacy store, even in a release preview.
  const objects=await run(`SELECT name,type FROM sqlite_schema WHERE sql IS NOT NULL AND
    (lower(name) GLOB 'relationship_*' OR lower(tbl_name) GLOB 'relationship_*'
     OR lower(name) GLOB 'initiative_version_*' OR lower(tbl_name) GLOB 'initiative_version_*'
     OR lower(name)='client_workspace_identity' OR lower(tbl_name)='client_workspace_identity')`);
  const identity=names.has("client_workspace_identity");
  const other=objects.filter(row=>row.type!=="table"||row.name!=="client_workspace_identity");
  if(!present.length&&other.length)throw Error("Unrecognized Relationships schema");
  if(!present.length&&!identity)return {};
  const owner=await partition(run,names,client,unseeded);
  if(!present.length)return {boundary:signature(owner)};
  if(present.length!==relationshipTables.length||present.some(n=>!relationshipTables.includes(n)))
    throw Error("Incomplete or unknown Relationships schema");
  const state=await inspectD1SchemaStatus(run,owner.organization,owner.client);
  if(!recoverySchemaReady(state))throw Error("Unverified Relationships schema");
  // Preserve the original paired-recovery fingerprint. Keep a separate
  // readable, tenant-free version receipt for onboarding and promotion.
  const applied=state.applied.map(({outcome,...step})=>step);
  const boundary=signature([owner,applied,state.enabled,state.opportunities]);
  return {boundary,ledger:d1Receipt(owner,state)};
}

// A missing history is valid for a legacy install only. Never silently treat
// a previously upgraded deployment as new, even if every managed table is gone.
export function verifyD1History(state,ledger){
  for(const prior of [state.onboardingD1,state.releaseD1]){
    if(prior===undefined)continue;
    if(!ledger||!Number.isSafeInteger(prior?.version)||prior.version<1||prior.version>ledger.version||
       prior.owner!==ledger.owner||!Array.isArray(prior.applied)||
       signature(prior.applied)!==signature(ledger.applied.slice(0,prior.version)))
      throw Error("Installed D1 history differs from the recorded deployment");
  }
}

export async function onboardingSchema(run,state,client){
  const tables=await run("SELECT name FROM sqlite_schema WHERE type='table'");
  // Only an already pinned customer ledger can precede its first project.
  const unseeded=!!state.onboardingD1&&!state.live&&!state.seeded&&!state.releaseD1;
  const evidence=await workspaceSchemaEvidence(run,tables,client,unseeded);
  verifyD1History(state,evidence.ledger);
  return evidence;
}

// Keep values out of operator receipts. A paired restore may repair data but
// may never rewind a committed audit event or reopen an accepted request key.
export async function relationshipInventory(run){
  const tables=await run("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name");
  const {boundary}=await workspaceSchemaEvidence(run,tables);
  if(!boundary)return {};
  if(!tables.some(t=>t.name==="relationship_records"))return {boundary};
  const order=" ORDER BY organization,actor,request_id";
  const events=await run("SELECT * FROM relationship_events"+order);
  const receipts=await run("SELECT * FROM relationship_receipts"+order);
  const records=await run("SELECT * FROM relationship_records ORDER BY organization,project,id");
  const history=[events,receipts];
  if(tables.some(t=>t.name==="initiative_version_records")){
    history.push(await run("SELECT * FROM initiative_version_records ORDER BY project,number"));
  }
  return {boundary,history:signature(history),data:signature(records)};
}
