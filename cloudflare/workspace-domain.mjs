import {isDeepStrictEqual as same} from "node:util";
import {pilot} from "./account.mjs";
import {coversHost} from "./provision.mjs";
import {operatorRequest} from "./operator-request.mjs";

export const workspaceHost="workspace.learnrudi.com";
const original=pilot.host+"/workspace";
const supported=[original,workspaceHost];

// Only these exact public destinations may use the existing workspace audience.
export function hasWorkspaceHost(app){
  const legacy=app.self_hosted_domains??[];
  const list=app.destinations??[];
  if(list.some(d=>d.type&&d.type!=="public"))throw Error("Unexpected Access destination type");
  const names=list.length?list.map(d=>d.uri):legacy;
  for(const values of [names,legacy]){
    if(values.length&&(!values.includes(original)||values.some(v=>!supported.includes(v))||
      values.length!==new Set(values).size))throw Error("Unexpected workspace application destinations");
  }
  if(legacy.includes(workspaceHost)&&!names.includes(workspaceHost))throw Error("Workspace destinations disagree");
  return names.includes(workspaceHost);
}

export async function probeWorkspaceHost(issuer,audience,request=fetch){
  for(const path of ["/","/workspace","/workspace/","/workspace/api","/workspace/save","/workspace/plans/w-"+"0".repeat(64)]){
    const response=await operatorRequest("https://"+workspaceHost+path,{redirect:"manual"},request);
    const location=response.headers.get("location");
    const login=location&&new URL(location);
    if(![302,303,307,308].includes(response.status)||!login||login.origin!==issuer||
      login.pathname!=="/cdn-cgi/access/login/"+workspaceHost||login.searchParams.get("kid")!==audience)
      throw Error("Workspace sign-in not verified. Check Access, DNS and TLS.");
  }
}

async function inventory(api,zone,app){
  const apps=await api("/access/apps?per_page=100");
  if(!apps.some(item=>item.id===app.id)||apps.some(item=>item.id!==app.id&&coversHost(item,workspaceHost)))
    throw Error("Conflicting workspace Access coverage");
  const routes=await api("/zones/"+zone+"/workers/routes");
  if(routes.some(r=>coversHost({domain:r.pattern},workspaceHost)))throw Error("Existing workspace route");
  const domains=(await api("/workers/domains")).filter(d=>d.hostname===workspaceHost);
  const [domain]=domains;
  if(domains.length>1||domain&&(!domain.id||domain.environment!=="production"||domain.service!==pilot.worker||
    domain.zone_id!==zone||domain.enabled===false||domain.previews_enabled||!hasWorkspaceHost(app)))
    throw Error("Unexpected workspace binding. Do not replace it.");
  return domain;
}

export async function setupHost({api,zone,app,issuer,apply=false,verify,request=fetch}){
  const secured=hasWorkspaceHost(app);
  const bound=await inventory(api,zone,app);
  const origin={hostname:workspaceHost,zone_id:zone,enabled:true,previews_enabled:false};
  if(!bound){
    const path="/workers/scripts/"+pilot.worker+"/domains/changeset?replace_state=false";
    const plan=await api(path,{method:"POST",body:[origin]});
    if(plan.conflicting.length||plan.removed.length||plan.updated.length||
       plan.added.length!==1||plan.added[0].hostname!==workspaceHost)throw Error("Workspace DNS or hostname conflict");
  }
  if(bound)await probeWorkspaceHost(issuer,app.aud,request);
  if(!apply||bound)return {access:secured?"verified":"add destination",domain:bound?"verified":"add hostname"};
  const path="/access/apps/"+app.id;
  if(!same(await api(path),app))throw Error("Workspace Access application changed");
  if(!secured){
    const body={...app,destinations:supported.map(uri=>({type:"public",uri})),
      policies:app.policies.map(({id,precedence})=>({id,precedence:precedence??1}))};
    for(const field of ["id","aud","created_at","updated_at","self_hosted_domains","uid","account_id"])delete body[field];
    await api(path,{method:"PUT",body});
  }
  const latest=await verify();
  if(latest.id!==app.id||latest.aud!==app.aud||!hasWorkspaceHost(latest)||
     !same(latest.allowed_idps,app.allowed_idps)||latest.auto_redirect_to_identity!==app.auto_redirect_to_identity)
    throw Error("Workspace audience or identity provider changed");
  if(await inventory(api,zone,latest))throw Error("Workspace domain changed during setup");
  const result=await api("/workers/domains",{method:"PUT",body:{...origin,service:pilot.worker,environment:"production",
    override_existing_origin:false,override_existing_dns_record:false}});
  if(!result.id||(await inventory(api,zone,latest))?.id!==result.id)throw Error("Workspace binding not confirmed");
  await probeWorkspaceHost(issuer,app.aud,request);
  return {access:"verified",domain:"verified"};
}
