import {isDeepStrictEqual as same} from "node:util";
import {privateWorkspaceHost} from "./workspace-address.mjs";
import {pilot} from "./account.mjs";
import {coversHost} from "./provision.mjs";
import {operatorRequest} from "./operator-request.mjs";

export const workspaceHost="workspace.learnrudi.com";
const original=pilot.host+"/workspace";
const privateWorkspaceDestination=privateWorkspaceHost+"/workspace";
// The existing setup command still provisions only the original pair.
const supported=[original,workspaceHost];
const allowed=[...supported,privateWorkspaceDestination];

// Only these exact public destinations may use the existing workspace audience.
export function workspaceHosts(app){
  const legacy=app.self_hosted_domains??[];
  const list=app.destinations??[];
  if(list.some(d=>d.type&&d.type!=="public"))throw Error("Unexpected Access destination type");
  const names=list.length?list.map(d=>d.uri):legacy;
  for(const values of [names,legacy]){
    if(values.length&&(!values.includes(original)||values.some(v=>!allowed.includes(v))||
      values.includes(privateWorkspaceDestination)&&!values.includes(workspaceHost)||
      values.length!==new Set(values).size))throw Error("Unexpected workspace application destinations");
  }
  if(legacy.some(name=>!names.includes(name)))throw Error("Workspace destinations disagree");
  return {workspaceHost:names.includes(workspaceHost),privateWorkspace:names.includes(privateWorkspaceDestination)};
}

export function hasWorkspaceHost(app){
  return workspaceHosts(app).workspaceHost;
}

export async function probeWorkspaceHost(issuer,audience,request=fetch,host=workspaceHost){
  const paths=["/workspace","/workspace/","/workspace/api","/workspace/save","/workspace/plans/w-"+"0".repeat(64)];
  if(host===workspaceHost)paths.unshift("/");
  else if(host!==privateWorkspaceHost)throw Error("Unexpected workspace hostname");
  for(const path of paths){
    const response=await operatorRequest("https://"+host+path,{redirect:"manual"},request);
    const location=response.headers.get("location");
    const login=location&&new URL(location);
    if(![302,303,307,308].includes(response.status)||!login||login.origin!==issuer||
      login.pathname!=="/cdn-cgi/access/login/"+host||login.searchParams.get("kid")!==audience)
      throw Error("Workspace sign-in not verified. Check Access, DNS and TLS.");
  }
}

async function inventory(api,zone,appId,host){
  const apps=await api("/access/apps?per_page=100");
  if(!apps.some(item=>item.id===appId)||apps.some(item=>item.id!==appId&&coversHost(item,host)))
    throw Error("Conflicting workspace Access coverage");
  const routes=await api("/zones/"+zone+"/workers/routes");
  if(routes.some(r=>coversHost({domain:r.pattern},host)))throw Error("Existing workspace route");
  const domains=(await api("/workers/domains")).filter(d=>d.hostname===host);
  const [domain]=domains;
  if(domains.length>1||domain&&(!domain.id||domain.environment!=="production"||domain.service!==pilot.worker||
    domain.zone_id!==zone||domain.enabled===false||domain.previews_enabled))
    throw Error("Unexpected workspace binding. Do not replace it.");
  return domain;
}

// Read-only. Never enroll an organization or attach a hostname during a release.
export async function verifyPrivateWorkspaceHost(api,zone,appId,issuer,settings,request=fetch,pending=false){
  if(!settings.privateWorkspace){
    const domains=await api("/workers/domains");
    const routes=await api("/zones/"+zone+"/workers/routes");
    if(domains.some(d=>d.hostname===privateWorkspaceHost&&d.service===pilot.worker)||
      routes.some(r=>r.script===pilot.worker&&coversHost({domain:r.pattern},privateWorkspaceHost)))
      throw Error("Missing private workspace Access destination");
    return;
  }
  if(!await inventory(api,zone,appId,privateWorkspaceHost)){
    // Only the scoped provisioner may resume after Access succeeded but binding failed.
    if(pending)return;
    throw Error("Missing private workspace binding");
  }
  await probeWorkspaceHost(issuer,settings.WORKSPACE_AUD,request,privateWorkspaceHost);
}

export async function setupHost({api,zone,app,issuer,apply=false,verify,request=fetch,privatePath=false}){
  const host=privatePath?privateWorkspaceHost:workspaceHost;
  const protectedHost=record=>privatePath?workspaceHosts(record).privateWorkspace:hasWorkspaceHost(record);
  const secured=protectedHost(app);
  async function checkExisting(){
    if(!privatePath)return;
    if(!hasWorkspaceHost(app)||!await inventory(api,zone,app.id,workspaceHost))
      throw Error("Missing existing Workspace domain or Access destination");
    await probeWorkspaceHost(issuer,app.aud,request);
  }
  await checkExisting();
  const bound=await inventory(api,zone,app.id,host);
  if(bound&&!secured)throw Error("Unexpected workspace binding. Do not replace it.");
  const origin={hostname:host,zone_id:zone,enabled:true,previews_enabled:false};
  if(!bound){
    const path="/workers/scripts/"+pilot.worker+"/domains/changeset?replace_state=false";
    const plan=await api(path,{method:"POST",body:[origin]});
    if(plan.conflicting.length||plan.removed.length||plan.updated.length||
       plan.added.length!==1||plan.added[0].hostname!==host)throw Error("Workspace DNS or hostname conflict");
  }
  if(bound)await probeWorkspaceHost(issuer,app.aud,request,host);
  if(!apply||bound)return {access:secured?"verified":"add destination",domain:bound?"verified":"add hostname"};
  const path="/access/apps/"+app.id;
  if(!same(await api(path),app))throw Error("Workspace Access application changed");
  if(!secured){
    const previous=app.destinations?.length?app.destinations:supported.map(uri=>({type:"public",uri}));
    const destinations=privatePath?[...previous,{type:"public",uri:privateWorkspaceDestination}]:
      supported.map(uri=>({type:"public",uri}));
    const body={...app,destinations,
      policies:app.policies.map(({id,precedence})=>({id,precedence:precedence??1}))};
    for(const field of ["id","aud","created_at","updated_at","self_hosted_domains","uid","account_id"])delete body[field];
    await api(path,{method:"PUT",body});
  }
  const latest=await verify();
  if(latest.id!==app.id||latest.aud!==app.aud||!protectedHost(latest)||
     !same(latest.allowed_idps,app.allowed_idps)||latest.auto_redirect_to_identity!==app.auto_redirect_to_identity)
    throw Error("Workspace audience or identity provider changed");
  await checkExisting();
  if(await inventory(api,zone,latest.id,host))throw Error("Workspace domain changed during setup");
  if(privatePath&&!same(await api(path),latest))throw Error("Workspace Access application changed");
  const result=await api("/workers/domains",{method:"PUT",body:{...origin,service:pilot.worker,environment:"production",
    override_existing_origin:false,override_existing_dns_record:false}});
  if(!result.id||(await inventory(api,zone,latest.id,host))?.id!==result.id)throw Error("Workspace binding not confirmed");
  await checkExisting();
  await probeWorkspaceHost(issuer,app.aud,request,host);
  return {access:"verified",domain:"verified"};
}
