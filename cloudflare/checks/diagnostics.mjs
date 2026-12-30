import assert from "node:assert/strict";
import test from "node:test";
import {observed} from "../diagnostics.mjs";
import {incidentMonitor} from "../incident-monitor.mjs";
import {workerBundle} from "../bundle.mjs";
import {portalBundle} from "../portal-bundle.mjs";
import {bundleMcp} from "../remote-mcp/bundle.mjs";

const secret="private-client@example.org";
const req=new Request("https://example.org/projects/private-client?key="+secret,
  {method:"POST",headers:{"X-Workspace-Reference":"a".repeat(32),Authorization:secret},body:secret});
const unavailable=ref=>new Response("Unavailable. Reference "+ref,{status:503});

test("diagnostics exclude raw errors, request metadata and input even on an unavailable logger",async t=>{
  const events=[];
  for(const level of ["warn","error"])t.mock.method(console,level,value=>events.push(value));
  for(const status of [400,403,409,413,503]){
    const result=await observed("portal",()=>new Response(null,{status}),unavailable)(req);
    const event=events.at(-1);
    assert.equal(result.status,status);
    assert.equal(event.reference,result.headers.get("X-Workspace-Reference"));
    assert.notEqual(event.reference,"a".repeat(32));
    assert.equal(event.route,"save");
    assert.equal(event.status,status);
    assert.ok(event.durationMs>=0);
  }
  assert.deepEqual(events.map(e=>e.kind),["validation","access","conflict","size","unavailable"]);
  const thrown=new TypeError(secret);
  thrown.name=secret;
  const res=await observed("workspace",()=>{throw thrown},unavailable)(req);
  assert.equal(events.at(-1).kind,"type");
  assert.ok((await res.text()).includes(events.at(-1).reference));
  assert.equal(events.length,6);
  assert.equal(new Set(events.map(e=>e.reference)).size,6);
  assert.doesNotMatch(JSON.stringify(events),/private-client|example.org|Authorization|stack|message/);
  console.error.mock.mockImplementation(()=>{throw Error("sink offline")});
  assert.equal((await observed("workspace",()=>{throw thrown},unavailable)(req)).status,503);
  const committed=new Response("saved");
  assert.equal(await observed("workspace",()=>committed,unavailable)(req),committed);
});

test("a tool exception inside HTTP 200 carries the same opaque reference as one diagnostic",async t=>{
  const events=[];
  t.mock.method(console,"error",value=>events.push(value));
  const result=await observed("owner-mcp",(request,env,ctx,report)=>{
    const ref=report(Error(secret));
    return new Response(ref);
  },unavailable)(new Request("https://example.org/mcp"));
  assert.equal(result.status,200);
  assert.equal(events.length,1);
  assert.equal(await result.text(),result.headers.get("X-Workspace-Reference"));
  assert.equal(events[0].reference,result.headers.get("X-Workspace-Reference"));
  assert.equal(events[0].status,500);
  assert.equal(events[0].route,"mcp");
  assert.doesNotMatch(JSON.stringify(events),/private-client/);
});

test("every served build has a reproducible, distinct error fingerprint",async()=>{
  const fingerprints=new Set();
  for(const compile of [workerBundle,portalBundle,...["hosted","owner","pilot"].map(name=>()=>bundleMcp(name))]){
    const source=await compile();
    assert.doesNotMatch(source,/__WORKSPACE_BUILD_DIGEST__/);
    const fingerprint=source.match(/["']([a-f0-9]{20})["']/g);
    assert.ok(fingerprint);
    fingerprints.add(fingerprint.join(""));
    assert.equal(source,await compile());
  }
  assert.equal(fingerprints.size,5);
});

test("three distinct failures in five minutes alert once, two verified healthy probes recover",()=>{
  const observe=incidentMonitor();
  const sample={service:"workspace",route:"save",release:"b".repeat(20),event:"workspace.failure",status:503};
  const failure=(time,options={})=>observe({...sample,time,reference:String(time).padStart(32,"0"),...options});
  const probe=time=>failure(time,{event:"workspace.probe",status:200});
  assert.equal(failure(1),undefined);
  assert.equal(failure(300001),undefined);
  assert.equal(failure(300001),undefined);
  assert.equal(failure(300002,{status:413}),undefined);
  assert.equal(failure(300003,{service:"portal"}),undefined);
  assert.equal(failure(300004,{route:secret}),undefined);
  assert.equal(failure(300005),undefined);
  const alert=failure(300006,{private:secret});
  assert.equal(alert.event,"alert");
  assert.doesNotMatch(JSON.stringify(alert),/private-client/);
  assert.equal(probe(300007),undefined);
  assert.equal(failure(300008),undefined);
  assert.equal(probe(300009),undefined);
  assert.equal(probe(300009),undefined);
  assert.equal(probe(300010).event,"recovered");
  assert.equal(probe(300011),undefined);
});
