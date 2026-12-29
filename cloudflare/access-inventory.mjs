import {pilot} from "./account.mjs";
import {registeredClients,journal} from "./journal.mjs";
import {verifyPilot} from "./verify.mjs";
import {clientTarget} from "./request.mjs";

// Only return aggregate counts. Never print policies, identities or token values.
export function accessCounts(apps,entries){
  const ids=new Set(),policies=new Set();
  const groups=entries.map(({host,routes})=>{
    for(const {suffix,app,aud} of routes){
      const matching=apps.filter(x=>x.domain===host+suffix);
      const current=matching[0];
      if(matching.length!==1||!current.id||ids.has(current.id)||current.type!=="self_hosted"||
         (!app&&!aud)||app&&current.id!==app||aud&&current.aud!==aud||!current.policies?.length)
        throw Error("Registered Access application mismatch");
      ids.add(current.id);
      for(const policy of current.policies){
        if(!policy.id)throw Error("Unidentified Access policy");
        policies.add(policy.id);
      }
    }
    return {host,apps:routes.length};
  });
  return {accountApps:apps.length,projectApps:ids.size,attachedPolicies:policies.size,groups};
}

function registeredRoutes(client){
  const {resources:state,portal,sharedAccess}=journal(client).read();
  const host=portal?.target.host??(client===pilot.client?pilot.host:clientTarget(client,undefined,state.companySubdomain).host);
  const routes=[{suffix:"",app:state.app,aud:portal&&state.viewerAud}];
  if(client===pilot.client)routes.push({suffix:"/workspace",app:state.workspaceApp});
  if(portal)routes.push({suffix:"/projects",app:state.editorApp,aud:state.editorAud});
  if(sharedAccess)routes.push({suffix:"/shared",app:sharedAccess.app,aud:sharedAccess.audience});
  return {host,routes};
}

// The list endpoint can omit policy details. Fetch only the registered apps.
export async function accessReport(api,entries){
  const domains=new Set(entries.flatMap(({host,routes})=>routes.map(route=>host+route.suffix)));
  const apps=await api("/access/apps?per_page=100");
  const full=[];
  for(const app of apps){
    if(!domains.has(app.domain)){full.push(app);continue}
    if(!/^[a-z0-9-]+$/i.test(app.id??""))throw Error("Invalid Access app identifier");
    const details=await api("/access/apps/"+app.id);
    if(details.id!==app.id||details.domain!==app.domain)throw Error("Access application changed");
    full.push(details);
  }
  return accessCounts(full,entries);
}

export async function inventory(operator){
  await verifyPilot(operator);
  const counts=await accessReport(operator.api,registeredClients().map(registeredRoutes));
  console.log("Verified Cloudflare Access",JSON.stringify(counts));
}
