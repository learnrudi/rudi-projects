import {verifyWebOwner} from "./web-owner-policy.mjs";
import {pilot} from "./account.mjs";

import {ownerLabel as policyName,knownOwnerPolicy} from "./access-names.mjs";
export function verifyPolicy(policy,email){
  const rules=policy?.include;
  if(!knownOwnerPolicy(policy?.name)||policy.decision!=="allow"||rules?.length!==1||
     rules[0]?.email?.email?.toLowerCase()!==email||Object.keys(rules[0]).length!==1||
     policy.exclude?.length||policy.require?.length)
    throw Error("Access policy must allow only the signed-in RUDI owner");
}

export async function setupAccess({api,email},{state,save}){
  if(!state.policy){
    const policies=await api("/access/policies?per_page=100");
    if(policies.some(p=>knownOwnerPolicy(p.name)))throw Error("Access policy name already in use");
    const created=await api("/access/policies",{method:"POST",body:{
      name:policyName,decision:"allow",include:[{email:{email}}],exclude:[],require:[]
    }});
    if(!created.id)throw Error("Access policy creation unconfirmed");
    save({policy:created.id});
  }
  verifyPolicy(await api("/access/policies/"+state.policy),email);
  if(!state.app){
    const created=await api("/access/apps",{method:"POST",body:{
      name:policyName,type:"self_hosted",domain:pilot.host,
      app_launcher_visible:false,session_duration:"8h",policies:[{id:state.policy,precedence:1}]
    }});
    if(!created.id)throw Error("Access application creation unconfirmed");
    save({app:created.id});
  }
  const app=await api("/access/apps/"+state.app);
  const selected=await verifyWebOwner(api,app,state.policy,email,state.webOwner);
  if(app.domain!==pilot.host||app.type!=="self_hosted"||!app.aud||
     app.policies?.length!==1||app.policies[0].id!==selected)
    throw Error("Unexpected Access app or policy");
  const org=await api("/access/organizations");
  if(!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(org.auth_domain))throw Error("Cannot verify Access issuer");
  const providers=await api("/access/identity_providers");
  if(!providers.length)throw Error("No existing RUDI Access login provider was verified");
  console.log("Verified owner-only Access application and issuer.");
  return {issuer:"https://"+org.auth_domain,audience:app.aud};
}
