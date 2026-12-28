import {isDeepStrictEqual as same} from "node:util";
import {signature} from "./client-access.mjs";

// The original policy can also protect other applications. Never edit it.
// Each web owner application gets a separate exact-address policy.
const rules="/access/policies/";
const label=app=>"Workspace owner sign-ins · "+app.domain;
function definition(app,owner,alternate){
  if(typeof alternate!=="string"||!/^[a-z0-9._+-]+@learnrudi\.com$/.test(alternate)||
    !owner||owner===alternate)throw Error("Choose a distinct, approved company sign-in.");
  return {name:label(app),decision:"allow",require:[],exclude:[],
    include:[owner,alternate].sort().map(email=>({email:{email}}))};
}

async function dedicated(api,app,owner,alternate,id,attached){
  const expected=definition(app,owner,alternate);
  if(!id)throw Error("Missing web owner policy.");
  const rule=await api(rules+id);
  if(rule.id!==id||rule.name!==expected.name||rule.decision!=="allow"||rule.approval_required||rule.isolation_required||rule.require?.length||
     rule.exclude?.length||rule.include?.length!==2||
     !expected.include.every(entry=>rule.include.some(item=>same(entry,item))))
    throw Error("Web owner sign-ins changed.");
  const usage=await api(rules+id+"/usage");
  if(!Array.isArray(usage.apps)||usage.cross_account?.length||usage.apps.length!==(attached?1:0)||
     attached&&usage.apps[0].id!==app.id)throw Error("Unexpected web owner policy usage.");
}

// This function is also used on every read-only release check.
export async function verifyWebOwner(api,app,original,owner,link){
  if(!link)return original;
  if(app.type!=="self_hosted"||app.app_launcher_visible!==false||
    app.destinations?.some(d=>d.uri!==link.domain)||app.self_hosted_domains?.some(h=>h!==link.domain)||
    !app.id||app.id!==link.app||!app.aud||app.aud!==link.aud||app.domain!==link.domain||
    original!==link.original||owner!==link.owner||link.policy===original||
    app.policies?.length!==1||app.policies[0].id!==link.policy)
    throw Error("Mismatched web owner registration.");
  await dedicated(api,app,owner,link.alternate,link.policy,true);
  return link.policy;
}

// Provider object field order can vary between two reads of the same rule.
function ordered(value){
  if(Array.isArray(value))return value.map(ordered);
  if(!value||typeof value!=="object")return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])]));
}

function invariant(app){
  const copy={...app};
  for(const k of ["updated_at","created_at","policies"])delete copy[k];
  return copy;
}

async function attach(api,app,policy){
  const path="/access/apps/"+app.id;
  const body={...app,policies:[{id:policy,precedence:1}]};
  for(const k of ["id","aud","created_at","updated_at","uid","account_id","self_hosted_domains"])delete body[k];
  await api(path,{method:"PUT",body});
  const after=await api(path);
  if(!same(invariant(app),invariant(after))||after.policies?.length!==1||after.policies[0].id!==policy)
    throw Error("Check owner application settings before continuing.");
  return after;
}

export async function planWebOwner(api,{appId,domain,original,owner,alternate,link,action,version}){
  const app=await api("/access/apps/"+appId);
  const policy=await verifyWebOwner(api,app,original,owner,link);
  if(!["link","unlink"].includes(action)||!appId||!version||app.id!==appId||!app.aud||
     app.domain!==domain||app.type!=="self_hosted"||app.app_launcher_visible!==false||
     app.destinations?.some(d=>d.uri!==domain)||app.self_hosted_domains?.some(h=>h!==domain)||
     app.policies?.length!==1||app.policies[0].id!==policy||!original||
     link&&link.alternate!==alternate)throw Error("Check the exact web owner target and pair.");
  const primary=await api(rules+original);
  if(primary.id!==original||primary.decision!=="allow"||primary.isolation_required||primary.approval_required||primary.require?.length||primary.exclude?.length||
     !same(primary.include,[{email:{email:owner}}]))throw Error("Original owner sign-in differs.");
  const desired=definition(app,owner,alternate);
  const change=Boolean(link)!==(action==="link");
  const proof=signature(ordered([app,primary,desired,version,link,action]));
  return {app,proof,change,desired};
}

export async function applyWebOwner(api,options,proof,save){
  const {owner,alternate,original,action}=options;
  const {app,change,desired,proof:expected}=await planWebOwner(api,options);
  if(!proof||expected!==proof)throw Error("Review the current sign-in plan before applying.");
  if(!change)return;
  let link=null;
  if(action==="link"){
    const matches=(await api("/access/policies?per_page=100")).filter(p=>p.name===desired.name);
    if(matches.length>1)throw Error("Ambiguous web owner policy.");
    const policy=matches[0]??await api("/access/policies",{method:"POST",body:desired});
    await dedicated(api,app,owner,alternate,policy.id,false);
    link={app:app.id,aud:app.aud,domain:app.domain,original,owner,alternate,policy:policy.id};
  }
  if((await planWebOwner(api,options)).proof!==proof)throw Error("Web sign-in plan changed.");
  const selected=link?.policy??original;
  if(!same(await api("/access/apps/"+app.id),app))throw Error("Owner application changed during enrollment.");
  try{
    const after=await attach(api,app,selected);
    await verifyWebOwner(api,after,original,owner,link);
    if(!link)await dedicated(api,after,owner,alternate,options.link.policy,false);
    await save(link);
  }catch(error){
    // A concurrent change is never overwritten, even on recovery.
    const live=await api("/access/apps/"+app.id);
    if(same(invariant(live),invariant(app))&&live.policies?.length===1&&live.policies[0].id===selected&&
       same(await api("/access/apps/"+app.id),live))
      await attach(api,live,app.policies[0].id);
    throw error;
  }
}
