import {inspectD1SchemaStatus,readD1SchemaStatus,relationshipSchemaVersion,upgradeD1Schema} from "./schema-upgrades.mjs";

function relationshipSteps(steps){
  return steps.filter(step=>step.id<=relationshipSchemaVersion).map(({outcome,...step})=>step);
}

export function relationshipStatus(state){
  const ready=state.version>=relationshipSchemaVersion;
  const reason=ready?(state.enabled?"ready":"disabled"):state.reason;
  const {enabled,opportunities}=state;
  const status={ready,reason,enabled,opportunities,version:Math.min(state.version,relationshipSchemaVersion)};
  if(state.applied.length||state.pending.length){
    status.applied=relationshipSteps(state.applied);
    status.pending=relationshipSteps(state.pending);
  }
  return status;
}

export async function readRelationshipSchema(db,organization,client){
  return relationshipStatus(await readD1SchemaStatus(db,organization,client));
}

export async function inspectRelationshipSchema(run,organization,client){
  return relationshipStatus(await inspectD1SchemaStatus(run,organization,client));
}

// Explicit operator migrations only. A reviewed Relationships upgrade
// authorizes these existing versions even if the shared registry later grows.
export async function migrateRelationships(db,organization,client,beforeBatch){
  return relationshipStatus(await upgradeD1Schema(db,organization,client,beforeBatch,relationshipSchemaVersion));
}
