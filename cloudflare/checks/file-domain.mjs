import test from "node:test";
import assert from "node:assert/strict";
import {fileHost} from "../library-shares.mjs";
import {pilot} from "../account.mjs";
import {enableFileDomain} from "../file-domain.mjs";
import {fleet} from "../release-fixture.mjs";

function provider(){
  const domain={id:"files",zone_id:"zone",hostname:fileHost,service:pilot.worker,
    environment:"production",enabled:true,previews_enabled:false};
  const state={changes:[],domains:[],conflicts:[],routes:[],ready:true,guard:true};
  async function api(path,{method="GET",body}={}){
    if(path==="/zones/zone/workers/routes")return state.routes;
    if(path==="/workers/domains"&&method==="GET")return state.domains;
    if(path==="/workers/scripts/"+pilot.worker+"/domains/changeset?replace_state=false"&&method==="POST")
      return {added:[domain],conflicting:state.conflicts,updated:[],removed:[]};
    assert.equal(path,"/workers/domains");
    assert.equal(method,"PUT");
    assert.deepEqual(body,{hostname:fileHost,zone_id:"zone",service:pilot.worker,environment:"production",
      enabled:true,previews_enabled:false,override_existing_origin:false,override_existing_dns_record:false});
    state.changes.push("attach");
    state.domains.push({...domain});
    return domain;
  }
  async function run(sql,params){
    if(sql.startsWith("SELECT domain_id"))return state.id?[{domain_id:state.id}]:[];
    if(sql.includes("sqlite_master"))return state.guard?[{name:"retire_library_shares"}]:[];
    assert.ok(sql.startsWith("INSERT INTO library_delivery"));
    state.changes.push("enable");
    state.id=params[0];
  }
  async function request(url,options){
    assert.equal(new URL(url).hostname,fileHost);
    assert.equal(options.redirect,"manual");
    if(!state.ready)return Response.redirect("https://example.org");
    return url.endsWith("/s")?new Response("",{headers:{"X-Rudi-Files":"1"}}):new Response("",{status:404});
  }
  return {domain,state,enable:()=>enableFileDomain(api,"zone",run,request)};
}

test("one hostname setup is opt-in, verified before activation and retryable without another attach",async()=>{
  const {enable,state}=provider();
  state.ready=false;
  await assert.rejects(enable,/not ready/);
  assert.deepEqual(state.changes,["attach"]);
  state.ready=true;
  await enable();
  await enable();
  assert.deepEqual(state.changes,["attach","enable"]);
  state.domains[0].id="different";
  await assert.rejects(enable,/Unexpected/);
});

test("reject missing guard, conflicting DNS, overlapping route and a foreign Worker before any changes",async()=>{
  for(const failure of ["schema","dns","route","worker"]){
    const {enable,state,domain}=provider();
    if(failure==="schema")state.guard=false;
    if(failure==="dns")state.conflicts.push(fileHost);
    if(failure==="route")state.routes.push({pattern:"*.learnrudi.com/*"});
    if(failure==="worker")state.domains.push({...domain,service:"foreign"});
    await assert.rejects(enable,/schema|conflict|route|Unexpected/);
    assert.deepEqual(state.changes,[]);
  }
});

test("base release refuses a missing delivery domain once enabled",async t=>{
  t.mock.method(console,"log",()=>{});
  const {run,base,writes}=fleet(t);
  base.db.prepare("INSERT INTO library_delivery VALUES(1,'missing')").run();
  await assert.rejects(()=>run(true),/Unexpected file sharing hostname/);
  assert.deepEqual(writes,[]);
});
