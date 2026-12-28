import test from "node:test";
import assert from "node:assert/strict";
import {pilot} from "../account.mjs";
import {setupHost,workspaceHost,hasWorkspaceHost} from "../workspace-domain.mjs";

const issuer="https://example.cloudflareaccess.com";
function fixture(){
  const app={id:"workspace",type:"self_hosted",name:"Existing app",domain:pilot.host+"/workspace",aud:"original",
    session_duration:"8h",allowed_idps:["idp"],policies:[{id:"policy",precedence:1}]};
  const domains=[],apps=[app],routes=[],writes=[],probes=[];
  const plan={added:[{hostname:workspaceHost}],removed:[],updated:[],conflicting:[]};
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
      assert.deepEqual(body.destinations.map(d=>d.uri),[app.domain,workspaceHost]);
      return Object.assign(app,body);
    }
    assert.equal(path,"/workers/domains");
    assert(hasWorkspaceHost(app));
    assert.equal(body.override_existing_dns_record,false);
    assert.equal(body.override_existing_origin,false);
    domains.push({...body,id:"domain"});
    return domains[0];
  };
  const request=async url=>{
    assert.equal(new URL(url).hostname,workspaceHost);
    probes.push(new URL(url).pathname);
    return Response.redirect(issuer+"/cdn-cgi/access/login/"+workspaceHost+"?kid=original",302);
  };
  const call=(apply=false,extra={})=>setupHost({api,app,zone:"zone",issuer,apply,request,verify:async()=>app,...extra});
  return {call,app,apps,domains,routes,plan,writes,probes};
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
