import {createD1SchemaHistory,versionedSteps} from "./schema-history.mjs";
import {relationshipMigrationPlan} from "./relationships-migrations.mjs";
import {versionMigration} from "./version-migration.mjs";

// Append future shared D1 versions here. Version zero is an untracked legacy
// store. Only explicit operator upgrades can add durable history.
const plan=[...relationshipMigrationPlan,versionMigration];
const namespaces=Object.freeze(["relationship_","initiative_version_"]);
const history=createD1SchemaHistory(plan,namespaces);
export const managedD1Object=name=>namespaces.some(prefix=>name.toLowerCase().startsWith(prefix));

export async function pendingD1Versions(){
  const steps=await versionedSteps(plan);
  return steps.map(({id,name,schema,checksum})=>({id,name,checksum,objects:schema.length,outcome:"pending"}));
}

export const relationshipSchemaVersion=relationshipMigrationPlan.length;

// The optional Versions upgrade cannot disable a verified v2 recovery point.
// Only a complete schema or that exact verified prefix is compatible.
export function recoverySchemaReady(state){
  return state.ready||(state.reason==="pending"&&state.version===relationshipSchemaVersion&&
    state.pending.length===1&&state.pending[0].id===versionMigration.id);
}

function verifiedFlags(state){
  const relationships=state.version>=relationshipSchemaVersion;
  return {...state,enabled:relationships&&state.enabled,opportunities:relationships&&state.opportunities};
}

export async function readD1SchemaStatus(db,organization,client){
  return verifiedFlags(await history.read(db,organization,client));
}

// The operator read adapter uses an isolated or write-frozen store.
export async function inspectD1SchemaStatus(run,organization,client){
  return verifiedFlags(await history.inspect(run,organization,client));
}

export async function upgradeD1Schema(db,organization,client,beforeBatch,through){
  return verifiedFlags(await history.upgrade(db,organization,client,beforeBatch,through));
}
