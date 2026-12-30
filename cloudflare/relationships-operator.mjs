// Keep the existing Relationships preview shape and limit this operator to
// its reviewed versions. It cannot bootstrap a store or select a portal.
import {openD1Upgrade} from "./d1-rollout.mjs";
import {relationshipStatus} from "./relationships-schema.mjs";

export async function relationshipUpgrade(registration,resolve,reviewed){
  const operator=await openD1Upgrade(registration,resolve,"relationships");
  if(reviewed!==undefined)return relationshipStatus(await operator.apply(reviewed));
  const state=await operator.inspect();
  return {...relationshipStatus(state),digest:state.proof};
}
