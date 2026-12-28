import {readFileSync} from "node:fs";
import {checkpoint} from "./account.mjs";
import {workerBundle} from "./bundle.mjs";
import {applyWebOwner,planWebOwner,verifyWebOwner} from "./web-owner-policy.mjs";
import {configuration,root,target} from "./stage-state.mjs";
import {inspectStaging} from "./stage-sync.mjs";
import {mainHead} from "./stage-candidate.mjs";
import {promote,stageVersion} from "./release-version.mjs";

// A signed-in operator may enable only the already released company sign-in.
// The operator remains the recovery identity. Never change a shared policy.
export async function stageOwners(operator,record,original,apply){
  const {state,save}=record;
  const {primary,proof,action,...rest}=JSON.parse(readFileSync(0,"utf8"));
  const {state:base}=await checkpoint(operator,false);
  if(Object.keys(rest).length||!primary||primary!==base.webOwner?.alternate||
     primary!==base.releasedAlternate||base.webOwner.owner!==operator.email||
     !state.verified||!state.run||!state.releaseVersion||state.sha!==mainHead())
    throw Error("Require the released company owner and verified staging on current main");
  const source=await workerBundle();
  await inspectStaging(operator,state,source);
  const options={appId:state.app,domain:target.host,original,owner:operator.email,
    alternate:primary,action,version:state.releaseVersion,link:state.webOwner};
  const plan=await planWebOwner(operator.api,options);
  if(plan.app.aud!==state.aud)throw Error("Wrong staging audience");
  if(!apply||!plan.change)return {status:plan.change?"planned":"current",proof:plan.proof};
  await applyWebOwner(operator.api,options,proof,async webOwner=>{
    const next={...state,webOwner};
    const verify=async()=>{
      if(state.sha!==mainHead())throw Error("Staging source changed");
      const app=await operator.api("/access/apps/"+state.app);
      const policy=await verifyWebOwner(operator.api,app,original,operator.email,webOwner);
      if(app.aud!==state.aud||app.policies?.length!==1||app.policies[0].id!==policy)
        throw Error("Staging owner policy changed");
    };
    await verify();
    await inspectStaging(operator,state,source);
    const entry={operator,target,root,state,previous:state.releaseVersion,build:state.build,
      config:configuration(next,operator.email,state.sha),previousConfig:configuration(state,operator.email,state.sha),
      save:patch=>save({...patch,webOwner,verified:new Date().toISOString()})};
    const version=await stageVersion(entry,source);
    await inspectStaging(operator,state,source);
    await verify();
    await promote(entry,source,version,async workerTag=>{
      await inspectStaging(operator,{...next,workerTag,releaseVersion:version},source);
      await verify();
    });
  });
  return {status:"applied"};
}
