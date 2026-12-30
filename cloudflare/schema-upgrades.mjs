import {createD1SchemaHistory} from "./schema-history.mjs";
import {relationshipMigrationPlan} from "./relationships-migrations.mjs";

// Append future shared D1 versions here. Version zero is an untracked legacy
// store. Only explicit operator upgrades can add durable history.
const plan=[...relationshipMigrationPlan];
const history=createD1SchemaHistory(plan,["relationship_"]);

export const relationshipSchemaVersion=relationshipMigrationPlan.length;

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
