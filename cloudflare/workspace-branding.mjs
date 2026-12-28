import {isDeepStrictEqual as same} from "node:util";
import {pilot} from "./account.mjs";
import {guestLabel,ownerLabel,workspaceLabel,knownGuest,knownOwnerPolicy,knownWorkspace} from "./access-names.mjs";
import {guestAccess} from "./guest-access.mjs";
import {exclusive,journal} from "./journal.mjs";
import {currentBase} from "./publish.mjs";
import {verifyPilot} from "./verify.mjs";
import {workspaceAccess} from "./workspace-deploy.mjs";
import {hasWorkspaceHost} from "./workspace-domain.mjs";

// Only these registered pairs may be relabeled. Verify all three before any write.
function pairs(state,guest){
  const owner=value=>[ownerLabel,"RUDI Projects pilot"].includes(value);
  return [
    [state.workspaceApp,state.workspacePolicy,"/workspace",workspaceLabel,knownWorkspace,knownWorkspace],
    ...(state.webOwner?[]:[[state.app,state.policy,"",ownerLabel,owner,knownOwnerPolicy]]),
    [guest.app,guest.policy,"/shared",guestLabel,knownGuest,knownGuest]
  ];
}

async function singleUse(api,path,id){
  const usage=await api(path+"/usage");
  if(usage.apps?.length!==1||usage.apps[0].id!==id||usage.cross_account?.length)
    throw Error("Access policy is not exclusive to its registered application");
}

async function inspectLabels(api,state,guest){
  const apps=await api("/access/apps?per_page=100");
  const policies=await api("/access/policies?per_page=100");
  const items=[];
  for(const [id,policy,suffix,name,validApp,validRule] of pairs(state,guest)){
    if(![id,policy].every(v=>typeof v==="string"&&/^[a-z0-9-]{1,128}$/i.test(v)))
      throw Error("Invalid Access registration");
    const appPath="/access/apps/"+id,rulePath="/access/policies/"+policy;
    const app=await api(appPath),rule=await api(rulePath);
    const domain=pilot.host+suffix;
    if(app.id!==id||app.type!=="self_hosted"||app.domain!==domain||!app.aud||!validApp(app.name)||
       app.policies?.length!==1||app.policies[0].id!==policy||rule.id!==policy||!validRule(rule.name)||
       rule.decision!=="allow"||apps.some(x=>x.id!==id&&x.name===name)||policies.some(x=>x.id!==policy&&x.name===name))
      throw Error("Unexpected Access registration, name or collision for "+name);
    if(suffix==="/workspace"?!hasWorkspaceHost(app):
      app.destinations?.some(d=>d.uri!==domain)||app.self_hosted_domains?.some(host=>host!==domain))
      throw Error("Unexpected application destination");
    await singleUse(api,rulePath,id);
    items.push({path:appPath,name,initial:app},{path:rulePath,name,initial:rule,owner:id});
  }
  return items;
}

// Server timestamps and the expanded copies of attached rules change during a rename.
// Compare each full reusable rule separately and retain its existing priority on the app.
function settings(value){
  const copy={...value};
  for(const key of ["created_at","updated_at","name"])delete copy[key];
  if(copy.policies)copy.policies=copy.policies.map(({id,precedence})=>({id,precedence:precedence??1}));
  return copy;
}

async function rename(api,{path,name,initial,owner}){
  if(initial.name===name)return;
  if(owner)await singleUse(api,path,owner);
  const before=await api(path);
  if(before.name!==initial.name||!same(settings(before),settings(initial)))
    throw Error("Access configuration changed during branding");
  const body={...settings(before),name};
  for(const key of ["id","uid","aud","self_hosted_domains","app_count","reusable","precedence"])delete body[key];
  await api(path,{method:"PUT",body});
  const after=await api(path);
  if(after.name!==name||!same(settings(after),settings(initial)))
    throw Error("Check Access settings before continuing the rename");
}

export async function syncLabels(api,state,guest,apply=false){
  const items=await inspectLabels(api,state,guest);
  const pending=items.filter(i=>i.initial.name!==i.name);
  if(apply&&pending.length){
    for(const item of pending)await rename(api,item);
    const final=await inspectLabels(api,state,guest);
    if(final.some(({initial,name},i)=>initial.name!==name||!same(settings(initial),settings(items[i].initial))))
      throw Error("Access verification failed after branding");
  }
  return {checked:items.length,renamed:apply?pending.length:0,pending:apply?0:pending.length};
}

export async function workspaceBranding(operator,apply){
  return exclusive(".publish",()=>exclusive(pilot.client,async()=>{
    await currentBase(operator);
    const {receipt,access}=await verifyPilot(operator);
    const registration=journal(pilot.client).read();
    if(!registration.sharedAccess||!same(registration.resources,receipt.state))throw Error("Missing RUDI guest registration");
    const {WORKSPACE_AUD}=await workspaceAccess(operator,receipt,false);
    const shared=await guestAccess(operator.api,registration.sharedAccess,access.issuer,fetch);
    if(new Set([access.audience,WORKSPACE_AUD,shared]).size!==3)throw Error("Expected three separate audiences");
    const result=await syncLabels(operator.api,receipt.state,registration.sharedAccess,apply);
    if(apply)await currentBase(operator);
    console.log("RUDI Workspace Access labels",result);
  }));
}
