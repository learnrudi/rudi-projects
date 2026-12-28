import {isDeepStrictEqual as same} from "node:util";
import {guestLabel,knownGuest} from "./access-names.mjs";
import {pilot} from "./account.mjs";
import {guestAccess,verifyGuestRule} from "./guest-access.mjs";
import {exclusive,journal} from "./journal.mjs";
import {publish} from "./publish.mjs";
import {verifyPilot} from "./verify.mjs";
import {workspaceAccess} from "./workspace-deploy.mjs";

// Keep creation separate from release. Never adopt another application's
// policy, edit account login methods or authorize users in the workspace.
export async function registerGuests(api,store,issuer,existingAudiences,request=fetch,portal){
  const name=portal?guestLabel+" · "+portal.target.host:guestLabel;
  const matches=value=>portal?[name,"RUDI Projects guests · "+portal.target.host].includes(value):knownGuest(value);
  const domain=(portal?.target.host??pilot.host)+"/shared";
  const data=store.read();
  const save=patch=>{
    if(!same(store.read(),data))throw Error("Launch record changed during guest setup");
    Object.assign(data,patch);
    store.write(data);
  };
  if(!data.sharedAccess){
    const providers=(await api("/access/identity_providers")).filter(p=>p.type==="onetimepin");
    if(providers.length!==1||!providers[0].id)throw Error("Expected one existing email PIN provider");
    const {id}=providers[0];
    const apps=await api("/access/apps?per_page=100");
    if(apps.some(app=>app.domain===domain||matches(app.name)))throw Error("Guest Access application already exists");
    if(!data.guestSetupPolicy){
      const policies=await api("/access/policies?per_page=100");
      if(policies.some(rule=>matches(rule.name)))throw Error("Guest Access policy already exists");
      const created=await api("/access/policies",{method:"POST",body:{
        name,decision:"allow",include:[{login_method:{id}}],require:[],exclude:[]
      }});
      if(!created.id)throw Error("Missing guest policy receipt");
      save({guestSetupPolicy:created.id});
    }
    const policy=data.guestSetupPolicy;
    if(!/^[a-z0-9-]{1,128}$/i.test(policy))throw Error("Invalid guest policy receipt");
    const rule=await api("/access/policies/"+policy);
    verifyGuestRule(rule,policy,id);
    if(!matches(rule.name)||apps.some(app=>app.policies?.some(p=>(p.id??p)===policy)))
      throw Error("Unexpected guest policy attachment");
    const app=await api("/access/apps",{method:"POST",body:{
      type:"self_hosted",name,domain,app_launcher_visible:false,session_duration:"8h",
      allowed_idps:[id],auto_redirect_to_identity:true,policies:[{id:policy,precedence:1}]
    }});
    if(!app.id||!app.aud)throw Error("Missing guest application receipt");
    save({guestSetupPolicy:null,sharedAccess:{app:app.id,policy,audience:app.aud}});
  }
  if(existingAudiences.includes(data.sharedAccess.audience))throw Error("Expected separate guest audience");
  await guestAccess(api,data.sharedAccess,issuer,request,portal);
  console.log("Verified the dedicated guest email sign-in and redirects.");
}

export async function setupGuests(operator){
  return exclusive(".publish",()=>exclusive(pilot.client,async()=>{
    await publish(operator,false,{baseOnly:true});
    const {receipt,access}=await verifyPilot(operator);
    const workspace=await workspaceAccess(operator,receipt,false);
    const store=journal(pilot.client);
    if(!same(store.read()?.resources,receipt.state))throw Error("RUDI workspace receipts disagree");
    await registerGuests(operator.api,store,access.issuer,[access.audience,workspace.WORKSPACE_AUD]);
    await publish(operator,false,{baseOnly:true});
  }));
}
