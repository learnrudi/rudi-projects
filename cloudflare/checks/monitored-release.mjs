import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {consume} from "../production-approval.mjs";
import {healthModules} from "../health-package.mjs";
import {hash} from "../stage-candidate.mjs";
import {verifyWebModules} from "../monitored-release.mjs";
import {fleet} from "../release-fixture.mjs";

const {base:source,producer,release}=await healthModules();
const digest=hash(producer);
async function setup(t){
  const approvals=[];
  const f=fleet(t,{guests:true,multipart:true,approve:async(_,code,monitor)=>approvals.push([hash(code),monitor])});
  await f.run(true,source,true,true);
  f.writes.length=approvals.length=0;
  const publish=(request,apply=true)=>f.run(apply,source,true,false,request);
  return {...f,approvals,publish};
}

test("web monitoring attaches and detaches without D1 writes, changes to mail, guests or clients",async t=>{
  const {publish,base,one,two,writes,anchor,approvals}=await setup(t);
  const original=structuredClone(base.config),prior=structuredClone(anchor.state);
  assert.equal((await publish(digest,false))[0].status,"planned");
  assert.deepEqual(writes,[]);
  await publish(digest);
  assert.equal(base.config.main_module,"health-web.mjs");
  assert.deepEqual(base.config.bindings.slice(0,-2),original.bindings);
  assert.deepEqual(base.config.bindings.slice(-2).map(b=>b.name),["HEALTH_SINK","HEALTH_VERSION"]);
  assert.deepEqual(anchor.state,base.data.resources);
  assert.deepEqual(anchor.state.webMonitor,{base:hash(source),producer:digest,release,plainBuild:prior.build});
  assert.equal(base.data.previousEditor.version,prior.releaseVersion);
  assert.equal(base.data.previousEditor.build,prior.build);
  assert.deepEqual(base.data.previousEditor.config,original);
  assert.equal((await publish())[0].status,"current");
  assert.equal((await publish(digest))[0].status,"current");
  const attached=base.version;
  await publish("detach");
  assert.equal(base.data.previousEditor.version,attached);
  assert.equal(base.data.previousEditor.webMonitor.producer,digest);
  assert.deepEqual(base.config,original);
  assert.equal(anchor.state.webMonitor,null);
  assert.equal(anchor.state.build,prior.build);
  assert.deepEqual(approvals,[[hash(source),digest],[hash(source),"detach"]]);
  assert.deepEqual(writes,Array(2).fill(["versions","deployments"]).flat().map(p=>"/workers/scripts/rudi-projects/"+p));
  assert.equal(one.staged+two.staged,0);
});

test("monitoring cannot piggyback on another release, base, schema, digest or service",async t=>{
  const {run,publish,base,anchor,writes,approvals}=await setup(t);
  await assert.rejects(run(true,source,false,false,digest),/separate base/);
  await assert.rejects(run(true,source,true,true,digest),/separate base/);
  await assert.rejects(publish("detach"),/No registered/);
  await assert.rejects(publish("a".repeat(64)),/reviewed module/);
  await assert.rejects(run(true,"different",true,false,digest),/reviewed module/);
  const schema=anchor.state.releaseSchema;
  anchor.state.releaseSchema=base.data.resources.releaseSchema="old";
  await assert.rejects(publish(digest),/current base/);
  anchor.state.releaseSchema=base.data.resources.releaseSchema=schema;
  assert.deepEqual([writes,approvals],[[],[]]);
  await publish(digest);
  const sink=base.config.bindings.find(b=>b.name==="HEALTH_SINK");
  sink.environment="preview";
  await assert.rejects(publish(),/Hold production/);
  delete sink.environment;
  sink.entrypoint="Other";
  await assert.rejects(publish("detach"),/Hold production/);
  assert.equal(base.staged,2);
});

test("failed promotion restores the prior version and receipts with and without the producer",async t=>{
  const {publish,base,anchor}=await setup(t);
  const initial=structuredClone(base.data);
  base.wrongProducer=true;
  await assert.rejects(publish(digest),/Previous Worker confirmed.*modules differ/);
  assert.equal(base.version,initial.resources.releaseVersion);
  assert.deepEqual(base.data,initial);
  base.wrongProducer=false;
  await publish(digest);
  const prior=structuredClone(base.data);
  base.wrongCode=true;
  await assert.rejects(publish("detach"),/Previous Worker confirmed.*modules differ/);
  assert.equal(base.version,prior.resources.releaseVersion);
  assert.deepEqual(base.data,prior);
  assert.deepEqual(anchor.state,prior.resources);
});

test("a future regular base publication retains the monitored release and checks both modules",async t=>{
  const {base,anchor,publish,approvals}=await setup(t);
  await publish(digest);
  const monitored=base.version;
  anchor.state.build=base.data.resources.build="old monitored build";
  await publish();
  assert.notEqual(base.version,monitored);
  assert.equal(base.config.main_module,"health-web.mjs");
  assert.equal(base.data.previousEditor.version,monitored);
  assert.equal(base.versions.get(base.version).producer,producer);
  assert.deepEqual(approvals,[[hash(source),digest],[hash(source),digest]]);
  assert.equal((await publish())[0].status,"current");
});

test("a production proof cannot switch modules, detach implicitly or be replayed",t=>{
  const dir=mkdtempSync(join(tmpdir(),"monitor-approval-"));
  t.after(()=>rmSync(dir,{recursive:true}));
  const state={sha:"a".repeat(40),build:hash(source),releaseVersion:"staged"};
  const file=join(dir,"production-"+state.sha+"-"+state.build+".json");
  const approve=monitor=>writeFileSync(file,JSON.stringify({sha:state.sha,digest:state.build,version:"staged",time:1,monitor}));
  approve();
  assert.throws(()=>consume(state,dir,2,digest),/selection/);
  approve(digest);
  for(const other of [undefined,"detach","f".repeat(64)])assert.throws(()=>consume(state,dir,2,other),/selection/);
  assert.throws(()=>consume(state,dir,1800002,digest),/expired/);
  consume(state,dir,2,digest);
  assert.throws(()=>consume(state,dir,2,digest),/Production held/);
});

test("readback requires distinct named modules, exact bytes and no extras",()=>{
  const part=(name,data)=>'--test\r\nContent-Disposition: form-data; name="'+name+'"\r\n\r\n'+data+'\r\n';
  const a=part("worker.mjs","base"),b=part("health-web.mjs","wrapper"),end="--test--";
  verifyWebModules(b+a+end,"base","wrapper");
  for(const invalid of [a+b+b+end,a+a+end,a+b+end+"extra",a+b.replace("wrapper","wrapper ")+end])
    assert.throws(()=>verifyWebModules(invalid,"base","wrapper"),/modules differ/);
});
