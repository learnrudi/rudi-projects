import assert from "node:assert/strict";
import test from "node:test";
import {rehearsal} from "../stage-alert.mjs";
import {sampleOrigin,sampleOwner} from "../sandbox.mjs";
import {workspaceFrom} from "../invite-sender.mjs";

const build="a".repeat(40),release="b".repeat(20),run="c".repeat(32);
const seed={slug:"w-"+"1".repeat(64),role:"owner"};
const responder="oncall@example.org";

function scenario({failure,receipt,mode="email",expires=Date.now()+60000}={}){
  const calls=[],messages=[],markers=[];
  const files={async put(key,value,options){
    assert.equal(key,"stage-drills/v1/"+run);
    if(options?.onlyIf.get("If-None-Match")==="*"&&markers.length)return null;
    markers.push(value);
    return {etag:"stored"};
  }};
  const env={STAGE_FILES:files,STAGE_BUILD:build,STAGE_OWNER:responder,
    STAGE_DRILL:JSON.stringify({run,build,release,expires,mode}),
    STAGE_DRILL_MAIL:{async send(message){
      messages.push(message);
      if(receipt)return receipt(messages.length);
      return {messageId:"simulated-"+messages.length};
    }}};
  const app=rehearsal({async fetch(request,bindings){
    assert.equal(request.url,sampleOrigin+"/workspace/api");
    assert.deepEqual(await request.json(),{action:"list"});
    assert.ok(!("STAGE_DRILL_MAIL" in bindings)&&!("STAGE_DRILL" in bindings));
    const fault=files!==bindings.STAGE_FILES;
    calls.push(fault?"failed":"read");
    const special=failure?.(calls.length);
    if(special)return special;
    if(fault){
      const ref=String(calls.length).padStart(32,"0");
      return new Response(ref,{status:503,headers:{"X-Workspace-Reference":ref}});
    }
    return Response.json({email:sampleOwner,plans:[seed]},{headers:{"X-Workspace-Build":build}});
  }});
  const start=(origin=sampleOrigin)=>app.fetch(new Request(origin+"/workspace/monitor-drill",{
    method:"POST",headers:{Origin:origin,"X-Workspace-Drill":run,"Cf-Access-Jwt-Assertion":"synthetic"}}),env);
  return {start,calls,messages,markers};
}

test("one alert follows the third error and recovery follows two reads, with fixed private envelopes",async()=>{
  const {start,messages,calls,markers}=scenario();
  assert.equal((await start()).status,200);
  assert.deepEqual(calls,["read","failed","failed","failed","failed","read","read"]);
  assert.deepEqual(markers,["claimed","alert-accepted","pair-accepted"]);
  assert.deepEqual(messages.map(m=>m.subject),["alert","recovery"].map(s=>"[TEST] RUDI Workspace staging "+s+" · "+run));
  assert.ok(messages[0].text.includes(String(4).padStart(32,"0")));
  for(const item of messages){
    assert.deepEqual(Object.keys(item).sort(),["from","subject","text","to"]);
    assert.equal(item.to,responder);
    assert.equal(item.from,workspaceFrom);
    assert.doesNotMatch(item.text,/synthetic|https?:|@|Assertion|workspace-api/);
  }
});

test("closed windows and non-staging origins cannot claim or submit",async()=>{
  for(const demo of [scenario({expires:Date.now()-1}),scenario({expires:Date.now()+1800000})]){
    assert.equal((await demo.start()).status,403);
    assert.equal(demo.calls.length,0);
  }
  const demo=scenario();
  assert.equal((await demo.start("https://other.invalid")).status,403);
  assert.equal(demo.markers.length,0);
});

test("missing or conflicting fault evidence cannot generate an alert",async()=>{
  for(const response of [new Response(null,{status:503}),new Response("wrong",{status:503,
    headers:{"X-Workspace-Reference":"d".repeat(32)}})]){
    const demo=scenario({failure:n=>n===3&&response});
    assert.equal((await demo.start()).status,503);
    assert.equal(demo.messages.length,0);
  }
});

test("a failed probe, wrong build or missing sample never closes an alert",async()=>{
  for(const response of [new Response(null,{status:503}),
    Response.json({email:sampleOwner,plans:[seed]},{headers:{"X-Workspace-Build":"other"}}),
    Response.json({email:sampleOwner,plans:[]},{headers:{"X-Workspace-Build":build}})]){
    const demo=scenario({failure:n=>n===7&&response});
    assert.equal((await demo.start()).status,503);
    assert.deepEqual(demo.markers,["claimed","alert-accepted"]);
    assert.equal(demo.messages.length,1);
    assert.equal((await demo.start()).status,409);
  }
});

test("ambiguous provider results stop the drill without disclosing errors or resending",async()=>{
  for(const failed of [1,2]){
    const demo=scenario({receipt:n=>{
      if(n!==failed)return {messageId:"first"};
      if(n===1)throw Error("private provider error");
      return {};
    }});
    const result=await demo.start();
    assert.equal(result.status,503);
    assert.deepEqual(await result.json(),{phase:"review-required"});
    assert.equal((await demo.start()).status,409);
    assert.equal(demo.messages.length,failed);
    assert.ok(!demo.markers.includes("pair-accepted"));
  }
});

test("capture refuses an attached mail binding or an unknown mode before claiming",async()=>{
  for(const mode of ["capture","unknown",null]){
    const demo=scenario({mode});
    assert.equal((await demo.start()).status,403);
    assert.deepEqual([demo.calls,demo.messages,demo.markers],[[],[],[]]);
  }
});
