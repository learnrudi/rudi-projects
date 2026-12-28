import {workerBody,verifyBindings} from "../deploy.mjs";
import {deployedWorker} from "../provision.mjs";
import {checksum} from "../storage.mjs";
import {bundleMcp} from "./bundle.mjs";
import {target,label,oauth,inventory} from "./staging.mjs";

const root="/workers/scripts/"+target.worker;

export async function verifyWorker(api,bindings,tag,destination=target){
  const root="/workers/scripts/"+destination.worker;
  const flags=await api(root+"/subdomain");
  if(flags.enabled!==false||flags.previews_enabled!==false)throw Error("MCP development URLs must be disabled.");
  const live=await deployedWorker(api,destination);
  if(!tag||tag!==live.tag)throw Error("MCP version changed.");
  verifyBindings(live.bindings,bindings);
  return live.id;
}

export async function attach(api,zone,target){
  const root="/workers/scripts/"+target.worker;
  const origin={hostname:target.host,zone_id:zone,enabled:true,previews_enabled:false};
  const change=await api(root+"/domains/changeset?replace_state=false",{method:"POST",body:[origin]});
  if(change.conflicting.length||change.removed.length||change.updated.length||
     change.added.length!==1||change.added[0].hostname!==target.host)throw Error("MCP DNS conflict.");
  const bound=await api("/workers/domains",{method:"PUT",body:{...origin,service:target.worker,
    environment:"production",override_existing_origin:false,override_existing_dns_record:false}});
  if(!bound.id||bound.hostname!==target.host||bound.service!==target.worker)throw Error("Check the MCP hostname.");
  return bound.id;
}

// No API writes during verify. A rerun can resume the exact deployment but cannot
// overwrite a different Worker, alter an existing policy or attach storage.
export async function publish(operator,policy,start,apply){
  const {api,email}=operator;
  const source=await bundleMcp("pilot");
  const digest=await checksum(new TextEncoder().encode(source));
  let state=start;
  if(apply&&!state.app){
    const app=await api("/access/apps",{method:"POST",body:{
      type:"self_hosted",domain:target.host,name:label,session_duration:"8h",
      app_launcher_visible:false,policies:[{id:policy,precedence:1}],oauth_configuration:oauth
    }});
    state=await inventory(operator,policy);
    if(!app.id||app.id!==state.app?.id)throw Error("Staging Access creation not confirmed.");
  }
  if(!state.app)throw Error("No staging Access application.");
  const vars={MCP_OWNER:email,MCP_AUD:state.app.aud,ACCESS_ISSUER:state.issuer,MCP_BUILD:digest};
  const bindings=Object.entries(vars).map(([name,text])=>({type:"plain_text",name,text}));
  let tag=state.worker?.etag;
  if(apply&&!state.worker){
    const config={main_module:"worker.mjs",compatibility_date:"2026-08-01",bindings};
    const created=await api(root,{method:"PUT",body:workerBody(config,source)});
    if(created.id!==target.worker||!created.etag)throw Error("Check the staging Worker receipt.");
    tag=created.etag;
    await api(root+"/subdomain",{method:"POST",body:{enabled:false,previews_enabled:false}});
  }
  if(!tag)throw Error("Staging Worker missing.");
  const revision=await verifyWorker(api,bindings,tag);
  let id=state.domain?.id;
  if(apply&&!id)id=await attach(api,state.zone,target);
  const end=await inventory(operator,policy);
  if(!id||end.domain?.id!==id||end.app?.aud!==vars.MCP_AUD||end.issuer!==state.issuer||
    end.worker?.etag!==tag||await verifyWorker(api,bindings,tag)!==revision)
    throw Error("Staging configuration changed during verification.");
  console.log("Verified isolated synthetic Worker and owner-only Access app.",{revision,digest});
  await discovery(state.issuer);
}

export async function discovery(issuer,request=fetch,base="https://"+target.host){
  const get=(url,options)=>request(url,{...options,redirect:"manual",signal:AbortSignal.timeout(15000)});
  const response=await get(base+"/mcp",{method:"POST",headers:{"Content-Type":"application/json",
    Accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list",params:{}})});
  const header=response.headers.get("www-authenticate")??"";
  const metadata=header.match(/resource_metadata="([^"]+)"/i)?.[1];
  if(response.status!==401||!/^Bearer\b/i.test(header)||!metadata||
    !["oauth-protected-resource","oauth-protected-resource/mcp","cloudflare-access-protected-resource/mcp"]
      .some(path=>metadata===base+"/.well-known/"+path))
    throw Error("Expected an MCP OAuth challenge. HTTP "+response.status+".");
  async function json(url){
    const res=await get(url);
    if(!res.ok)throw Error("OAuth metadata HTTP "+res.status);
    return res.json();
  }
  const resource=await json(metadata);
  const allowed=value=>typeof value==="string"&&[base,issuer].includes(new URL(value).origin);
  const auth=resource.authorization_servers?.[0];
  if(![base,issuer].includes(auth)||![base,base+"/",base+"/mcp"].includes(resource.resource))throw Error("Unexpected OAuth metadata.");
  const server=await json(new URL("/.well-known/oauth-authorization-server",auth));
  if(server.issuer!==auth||![server.authorization_endpoint,server.token_endpoint,server.registration_endpoint].every(allowed)||
    !server.code_challenge_methods_supported?.includes("S256"))throw Error("OAuth discovery incomplete.");
  console.log("Verified unauthenticated denial, OAuth discovery, dynamic registration and PKCE metadata.",base+"/mcp");
}
