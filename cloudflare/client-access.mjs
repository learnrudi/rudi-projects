import {createHash} from "node:crypto";

export const signature=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

function allowList(policy,name){
  if(policy.name!==name||policy.decision!=="allow"||policy.require?.length||policy.exclude?.length||
     !policy.include?.length||policy.isolation_required||policy.approval_required)
    throw Error("Unexpected Access policy settings");
  return policy.include.map(rule=>{
    const email=rule.email?.email;
    if(typeof email!=="string"||Object.keys(rule).length!==1)throw Error("Expected individual Access emails");
    return email.toLowerCase();
  }).sort();
}

function verifyApp(app,host,policy){
  if(app.domain!==host||app.type!=="self_hosted"||!app.aud||app.policies?.length!==1||
    app.policies[0].id!==policy||app.app_launcher_visible!==false||app.session_duration!=="8h"||
    app.self_hosted_domains?.some(d=>d!==host)||app.destinations?.some(d=>d.uri!==host))
    throw Error("Access application settings changed");
}

async function reconcile(api,receipt,host,emails,write){
  const {state,save}=receipt;
  const name=host+" project members";
  const rules=list=>({name,decision:"allow",include:list.map(email=>({email:{email}})),exclude:[],require:[]});
  const expected=[...new Set(emails)].sort();
  if(!state.policy){
    if(!write)throw Error("Missing policy");
    const policies=await api("/access/policies?per_page=100");
    if(policies.some(item=>item.name===name))throw Error("Access policy name already in use");
    const policy=await api("/access/policies",{method:"POST",body:rules(expected)});
    if(!policy.id)throw Error("Missing policy receipt");
    save({policy:policy.id,admission:signature(expected)});
  }
  const path="/access/policies/"+state.policy;
  const current=allowList(await api(path),name);
  // A resumed PUT is valid only if the intended membership was checkpointed first.
  const hash=signature(current);
  if(hash!==state.admission&&(!write||hash!==state.pendingAdmission))throw Error("Access membership drift");
  const next=[...new Set([...current,...expected])].sort();
  if(signature(next)!==hash){
    if(!write||!state.app)throw Error("Access members missing");
    const apps=await api("/access/apps?per_page=100");
    if(!apps.some(app=>app.id===state.app)||apps.some(app=>app.id!==state.app&&
      (!Array.isArray(app.policies)||app.policies.some(p=>(p.id??p)===state.policy))))
      throw Error("Cannot safely update a shared Access policy");
    save({pendingAdmission:signature(next)});
    await api(path,{method:"PUT",body:rules(next)});
    if(signature(allowList(await api(path),name))!==signature(next))throw Error("Access update not confirmed");
  }
  if(state.pendingAdmission)save({admission:signature(next),pendingAdmission:null});
}

export async function clientAccess({api,target},receipt,members,issuer,write){
  const {state,save}=receipt;
  const {host}=target;
  const get=()=>api("/access/apps/"+state.app);
  if(state.app)verifyApp(await get(),host,state.policy);
  await reconcile(api,receipt,host,members.map(m=>m.email),write);
  if(!state.app){
    if(!write)throw Error("Missing Access app");
    const app=await api("/access/apps",{method:"POST",body:{
      name:host,type:"self_hosted",domain:host,app_launcher_visible:false,session_duration:"8h",
      policies:[{id:state.policy,precedence:1}]
    }});
    if(!app.id)throw Error("Missing application receipt");
    save({app:app.id});
  }
  const app=await get();
  verifyApp(app,host,state.policy);
  return {issuer,audience:app.aud};
}
