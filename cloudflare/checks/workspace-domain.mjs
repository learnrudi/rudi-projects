import test from "node:test";
import assert from "node:assert/strict";
import {pilot} from "../account.mjs";
import {fleet} from "../release-fixture.mjs";
import {setupHost,workspaceHost,hasWorkspaceHost,workspaceHosts,verifyPrivateWorkspaceHost} from "../workspace-domain.mjs";

const issuer="https://example.cloudflareaccess.com";
function fixture(privatePath=false){
  const app={id:"workspace",type:"self_hosted",name:"Existing app",domain:pilot.host+"/workspace",aud:"original",
    session_duration:"8h",allowed_idps:["idp"],policies:[{id:"policy",precedence:1}]};
  const domains=[],apps=[app],routes=[],writes=[],probes=[];
  const host=privatePath?privateHost:workspaceHost;
  if(privatePath){
    app.destinations=destinations(app.domain,workspaceHost);
    domains.push({id:"existing",service:pilot.worker,hostname:workspaceHost,environment:"production",zone_id:"zone"});
  }
  const plan={added:[{hostname:host}],removed:[],updated:[],conflicting:[]};
  const api=async(path,{method,body}={})=>{
    if(path==="/access/apps?per_page=100")return apps;
    if(path==="/zones/zone/workers/routes")return routes;
    if(path.includes("/changeset?replace_state=false"))return plan;
    if(!method&&path==="/workers/domains")return domains;
    if(!method&&path==="/access/apps/workspace")return app;
    assert.equal(method,"PUT");
    writes.push(path);
    if(path==="/access/apps/workspace"){
      assert.deepEqual(body.policies,app.policies);
      assert.deepEqual(body.allowed_idps,app.allowed_idps);
      assert.equal(body.domain,app.domain);
      assert.deepEqual(body.destinations.map(d=>d.uri),[app.domain,workspaceHost,...(privatePath?[next]:[])]);
      return Object.assign(app,body);
    }
    assert.equal(path,"/workers/domains");
    assert(hasWorkspaceHost(app));
    if(privatePath)assert(workspaceHosts(app).privateWorkspace);
    assert.equal(body.hostname,host);
    assert.equal(body.override_existing_dns_record,false);
    assert.equal(body.override_existing_origin,false);
    domains.push({...body,id:"domain"});
    return domains.at(-1);
  };
  const request=async url=>{
    const {hostname}=new URL(url);
    assert([workspaceHost,host].includes(hostname));
    probes.push(new URL(url).pathname);
    return Response.redirect(issuer+"/cdn-cgi/access/login/"+hostname+"?kid=original",302);
  };
  const call=(apply=false,extra={})=>setupHost({api,app,zone:"zone",issuer,apply,request,privatePath,verify:async()=>app,...extra});
  return {call,api,app,apps,domains,routes,plan,writes,probes};
}
test("Workspace setup checks the original audience before adding just one hostname and supports safe retries",async()=>{
  const {call,writes,probes}=fixture();
  assert.equal((await call()).domain,"add hostname");
  assert.deepEqual(writes,[]);
  assert.equal((await call(true)).domain,"verified");
  assert.deepEqual(writes,["/access/apps/workspace","/workers/domains"]);
  assert.deepEqual(probes.slice(0,4),["/","/workspace","/workspace/","/workspace/api"]);
  await call(true);
  assert.equal(writes.length,2);
  await assert.rejects(call(true,{request:async()=>new Response("unprotected")}),/sign-in/);
});
test("Conflicts and unexpected origins fail before changing Access or binding DNS",async()=>{
  for(const conflict of [f=>f.plan.conflicting.push({}),f=>f.apps.push({domain:"*.learnrudi.com"}),
    f=>f.routes.push({pattern:workspaceHost+"/api/*"}),f=>f.domains.push({hostname:workspaceHost,service:"other"}),
    f=>f.app.destinations=[{uri:"unexpected.example.org"}]]){
    const f=fixture();
    conflict(f);
    await assert.rejects(f.call(true));
    assert.deepEqual(f.writes,[]);
  }
  const f=fixture();
  await assert.rejects(f.call(true,{verify:async()=>({...f.app,aud:"different"})}),/audience/);
  assert.equal(f.domains.length,0);
});

const privateHost="rudi.learnrudi.com";
const original=pilot.host+"/workspace";
const next=privateHost+"/workspace";
const destinations=(...names)=>names.map(uri=>({type:"public",uri}));

test("only the existing Workspace pair may add the exact private path",()=>{
  const current=destinations(original,workspaceHost);
  const dual=destinations(original,workspaceHost,next);
  assert.deepEqual(workspaceHosts({destinations:current}),{workspaceHost:true,privateWorkspace:false});
  assert.deepEqual(workspaceHosts({destinations:dual}),{workspaceHost:true,privateWorkspace:true});
  assert(hasWorkspaceHost({self_hosted_domains:[original,workspaceHost,next]}));
  for(const target of [privateHost,next+"/",next+"/*","*.learnrudi.com/workspace",next+".example",workspaceHost])
    assert.throws(()=>workspaceHosts({destinations:destinations(original,workspaceHost,target)}));
  assert.throws(()=>workspaceHosts({destinations:destinations(original,next)}));
  assert.throws(()=>workspaceHosts({destinations:current,self_hosted_domains:[original,workspaceHost,next]}));
  assert.throws(()=>workspaceHosts({destinations:[...current,{type:"private",uri:next}]}));
});

test("the additional domain must use the existing Worker, zone and sign-in audience without writes",async()=>{
  const f=fixture();
  f.app.destinations=destinations(original,workspaceHost,next);
  const domain={id:"new",service:pilot.worker,hostname:privateHost,zone_id:"zone",environment:"production",enabled:true};
  const paths=[];
  const request=async url=>{
    const {hostname,pathname}=new URL(url);
    assert.equal(hostname,privateHost);
    paths.push(pathname);
    return Response.redirect(issuer+"/cdn-cgi/access/login/"+privateHost+"?kid=original",302);
  };
  const settings={privateWorkspace:true,WORKSPACE_AUD:f.app.aud};
  const verify=(fetcher=request)=>verifyPrivateWorkspaceHost(f.api,"zone",f.app.id,issuer,settings,fetcher);
  await assert.rejects(verify(),/Missing/);
  f.domains.push(domain);
  await verify();
  assert.deepEqual(paths,["/workspace","/workspace/","/workspace/api","/workspace/save","/workspace/plans/w-"+"0".repeat(64)]);
  await assert.rejects(verify(async()=>new Response("open")),/sign-in/);
  await assert.rejects(verify(async()=>Response.redirect(issuer+"/cdn-cgi/access/login/"+privateHost+"?kid=guest",302)),/sign-in/);
  for(const patch of [{enabled:false},{previews_enabled:true},{service:"another"},{zone_id:"other"},{environment:"dev"}]){
    f.domains[0]={...domain,...patch};
    await assert.rejects(verify(),/binding/);
  }
  f.domains[0]=domain;
  f.apps.push({id:"shadow",domain:next+"/plans"});
  await assert.rejects(verify(),/coverage/);
  f.apps.pop();
  f.routes.push({pattern:privateHost+"/*"});
  await assert.rejects(verify(),/route/);
  assert.deepEqual(f.writes,[]);
});

test("base release preview checks both sides of a partial change and accepts a return to the original pair",async t=>{
  const {api,domains,run,writes}=fleet(t);
  const app=await api("/access/apps/workspace");
  const preview=()=>run(false,"worker",true);
  app.destinations=destinations(original,workspaceHost);
  assert.equal((await preview())[0].status,"planned");
  domains.push({id:"rudi",hostname:privateHost,service:pilot.worker,zone_id:"zone",environment:"production"});
  await assert.rejects(preview(),/Missing private workspace Access/);
  app.destinations.push({type:"public",uri:next});
  assert.equal((await preview())[0].status,"planned");
  domains.pop();
  await assert.rejects(preview(),/Missing private workspace binding/);
  app.destinations.pop();
  assert.equal((await preview())[0].status,"planned");
  assert.deepEqual(writes,[]);
});

test("private hostname preview and setup preserve the existing domain and reuse the Access policy",async()=>{
  const f=fixture(true);
  const before=structuredClone(f.domains[0]);
  const saved=structuredClone(f.app.destinations);
  assert.deepEqual(await f.call(),{access:"add destination",domain:"add hostname"});
  assert.deepEqual(f.writes,[]);
  await f.call(true);
  assert.deepEqual(f.writes,["/access/apps/workspace","/workers/domains"]);
  assert.deepEqual(f.domains[0],before);
  assert.equal(f.domains[1].hostname,privateHost);
  assert.deepEqual(f.app.destinations,[...saved,{type:"public",uri:next}]);
  assert.deepEqual(await f.call(true),{access:"verified",domain:"verified"});
  assert.equal(f.writes.length,2);
});

test("a private domain cannot replace another origin or proceed with broken existing sign-in",async()=>{
  for(const conflict of [f=>f.domains.pop(),f=>f.app.destinations.pop(),f=>f.plan.removed.push({}),
    f=>f.apps.push({id:"other",domain:next}),f=>f.routes.push({pattern:privateHost+"/*"}),
    f=>f.domains.push({...f.domains[0],hostname:privateHost}),f=>f.plan.conflicting.push({})]){
    const f=fixture(true);
    conflict(f);
    await assert.rejects(f.call(true));
    assert.deepEqual(f.writes,[]);
  }
  const f=fixture(true);
  await assert.rejects(f.call(true,{request:async()=>new Response("open")}),/sign-in/);
  assert.deepEqual(f.writes,[]);
});

test("resume after Access changes without overwriting policy or repeating the write",async()=>{
  const f=fixture(true);
  await assert.rejects(f.call(true,{verify:async()=>({...f.app,aud:"different"})}),/audience/);
  assert.deepEqual(f.writes,["/access/apps/workspace"]);
  const check=pending=>verifyPrivateWorkspaceHost(f.api,"zone",f.app.id,issuer,
    {privateWorkspace:true,WORKSPACE_AUD:f.app.aud},undefined,pending);
  await assert.rejects(check(false),/Missing private workspace binding/);
  await check(true);
  assert.equal((await f.call()).access,"verified");
  await f.call(true);
  assert.deepEqual(f.writes,["/access/apps/workspace","/workers/domains"]);
});
