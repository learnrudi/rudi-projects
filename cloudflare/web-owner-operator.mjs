import {isDeepStrictEqual as same} from "node:util";
import {checkpoint,pilot} from "./account.mjs";
import {exclusive,journal} from "./journal.mjs";
import {primaryCheckout} from "./portal-home.mjs";
import {deployedWorker} from "./provision.mjs";
import {signature} from "./client-access.mjs";
import {verifyPilot} from "./verify.mjs";
import {workspaceAccess} from "./workspace-deploy.mjs";
import {planWebOwner,applyWebOwner} from "./web-owner-policy.mjs";

// This operator changes an owner application's sign-in policy only. It has no
// plan, viewer, invitation, membership or account-administration operations.
export async function webOwner(operator,input,apply){
  if(new URL("../",import.meta.url).href!==primaryCheckout().href)
    throw Error("Use the configured primary checkout for owner sign-ins.");
  const {client,host,owner,alternate,action,proof}=input;
  if(typeof client!=="string"||!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(client)||owner!==operator.email||
    Object.keys(input).some(k=>!["client","host","owner","alternate","action","proof"].includes(k)))
    throw Error("Supply one registered host and the exact operator-approved address pair.");
  const run=async()=>{
    const {api}=operator;
    const {access}=await verifyPilot(operator);
    const store=journal(client),record=store.read(),state=record?.resources;
    const base=client===pilot.client;
    const target=base?pilot:record?.portal?.target;
    if(!state?.live||!target||client!==target.client||!host||host!==target.host||
       !host.endsWith("."+pilot.zone)||state.pendingProject||state.pendingAdmission)
      throw Error("Missing or incomplete web owner target.");
    let anchor;
    if(base){
      anchor=await checkpoint(operator,apply);
      if(!same(anchor.state,state)||!state.workspaceActive)throw Error("Base operator receipts differ.");
      const settings=await workspaceAccess(operator,anchor,false);
      if(!settings.workspaceHost||settings.WORKSPACE_AUD===access.audience)
        throw Error("Verify the main workspace domain first.");
    }else if(state.portalContract!==signature(record.portal)||state.issuer!==access.issuer||
      !state.editorAud||state.editorAud===state.viewerAud||state.editorApp===state.app||
      state.ownerPolicy===state.policy||!state.portalRelease?.deployed)
      throw Error("Check portal owner enrollment.");
    const current=await deployedWorker(api,target);
    const binding=name=>current.bindings.find(b=>b.type==="plain_text"&&b.name===name)?.text;
    const version=base?state.releaseVersion:state.portalRelease.deployed;
    const released=base?state.releasedAlternate:state.portalRelease.alternate;
    if(!version||version!==current.id||state.workerTag!==current.tag||
      (binding("WEB_OWNER_ALTERNATE")??null)!==(released??null)||
      binding("ACCESS_ISSUER")!==access.issuer||binding("WORKSPACE_OWNER")!==owner||
      binding("ACCESS_AUD")!==(base?access.audience:state.editorAud))
      throw Error("Unexpected owner, issuer, live version or audience.");
    const options={owner,alternate,action,version,link:state.webOwner,
      appId:base?state.app:state.editorApp,domain:base?host:host+"/projects",
      original:base?state.policy:state.ownerPolicy};
    const plan=await planWebOwner(api,options);
    if(plan.app.aud!==binding("ACCESS_AUD"))throw Error("Unexpected owner application.");
    if(!apply)return {status:plan.change?"planned":"current",proof:plan.proof};
    await applyWebOwner(api,options,proof,async webOwner=>{
      if(!same(store.read(),record)||(await deployedWorker(api,target)).id!==version)
        throw Error("Owner registration or active version changed.");
      if(base&&!same((await checkpoint(operator,false)).state,state))throw Error("Base registration changed.");
      const patch={webOwner};
      if(anchor)anchor.save(patch);
      try{
        store.write({...record,resources:{...state,...patch}});
      }catch(error){
        if(anchor)anchor.save({webOwner:state.webOwner});
        throw error;
      }
    });
    return {status:plan.change?"registered":"current"};
  };
  return apply?exclusive(".publish",()=>exclusive(client,run)):run();
}
