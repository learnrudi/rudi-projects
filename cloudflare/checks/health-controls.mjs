import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {hash} from "../stage-candidate.mjs";
import {bucket,operate,worker} from "../health-controls.mjs";
import {healthModules,sourceConfig} from "../health-package.mjs";
import {runHealth} from "../health-collector.mjs";
import {schema} from "../stage-data.mjs";

const modules=await healthModules();
const start=Math.floor(Date.now()/60000)*60000,minute=60000;
const vars={CLIENT:"rudi",HOST:"rudi-projects.learnrudi.com",WORKSPACE_DOMAIN:"learnrudi.com",
  ACCESS_AUD:"editor",WORKSPACE_AUD:"workspace",WORKSPACE_OWNER:"owner@example.invalid"};
const plain=Object.entries(vars).map(([name,text])=>({name,text,type:"plain_text"}));
const baseConfig=sourceConfig({main_module:"worker.mjs",bindings:plain});
const cron="* * * * *";

test("the actual two-module build runs a private zero-argument sample against D1 without user grants",async t=>{
  const version=randomUUID();
  const web={name:"web",modules:[{type:"ESModule",path:"health-web.mjs",contents:modules.producer},
    {type:"ESModule",path:"worker.mjs",contents:modules.base}],bindings:{...vars,HEALTH_VERSION:{id:version}},
    d1Databases:["DB"],r2Buckets:["FILES"],compatibilityDate:"2026-08-01"};
  const client={name:"check",modules:true,script:`export default {async fetch(req,env){
    return Response.json(await env.TEST_ONLY.check())
  }}`,serviceBindings:{TEST_ONLY:{name:"web",entrypoint:"SyntheticRead"}},compatibilityDate:"2026-08-01"};
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[client,web],
    outboundService(){throw Error("No external requests")}}));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database("DB","web");
  for(const sql of schema())await db.prepare(sql).run();
  const call=async()=>await (await mf.dispatchFetch("https://fixture.invalid/")).json();
  const result=await call();
  assert.equal(result.version,version);
  assert.equal(result.row.status,200);
  assert.equal(result.release,modules.release);
  const files=await mf.getR2Bucket("FILES","web");
  await files.put("recovery/v1/current","unreviewed");
  assert.equal((await call()).row.status,503);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM projects").first()).n,0);
});

async function fixture(t){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {}",
    compatibilityDate:"2026-08-01",r2Buckets:["TEST"]}));
  t.after(()=>mf.dispose());
  const storage=await mf.getR2Bucket("TEST");
  const versions=new Map(),state={},sent=[],writes=[];
  const provider={history:[],rules:[{id:"existing",enabled:true,abortMultipartUploadsTransition:{}}],schedules:[]};
  const root="/workers/scripts/"+worker,web="/workers/scripts/rudi-projects",r2="/r2/buckets/"+bucket;
  const base={releaseVersion:randomUUID(),workerTag:"reviewed",live:true,workspaceActive:true,
    webMonitor:{base:hash(modules.base),producer:hash(modules.producer),release:modules.release}};
  const missing=()=>{throw Object.assign(Error("not found"),{status:404})};
  provider.deploy=id=>{
    const entry={id:randomUUID(),versions:[{version_id:id,percentage:100}]};
    provider.history.unshift(entry);
    provider.live=id;
    return structuredClone(entry);
  };
  function version(id,config){
    return {id,resources:{script:{etag:id},bindings:config.bindings,
      script_runtime:{compatibility_date:config.compatibility_date}}};
  }
  async function api(path,{method="GET",body,binary}={}){
    if(method!=="GET"){
      assert.ok(path===root||path.startsWith(root+"/")||path==="/r2/buckets"||path===r2+"/lifecycle");
      writes.push(path);
    }
    if(path==="/r2/buckets")return provider.bucket={name:body.name,creation_date:"fixture"};
    if(path===r2)return provider.bucket??missing();
    if(path===r2+"/domains/managed")return {enabled:!!provider.public};
    if(path===r2+"/domains/custom")return {domains:[]};
    if(path===r2+"/lifecycle"){
      if(body)provider.rules=body.rules;
      return {rules:provider.rules};
    }
    if(path.startsWith(r2+"/objects/")){
      const key=decodeURIComponent(path.slice((r2+"/objects/").length));
      assert.ok(key.startsWith("health/v1/"));
      const data=await storage.get(key);
      return data?new Uint8Array(await data.arrayBuffer()):missing();
    }
    if(path==="/workers/domains")return [];
    if(path===root+"/subdomain")return {enabled:false,previews_enabled:false};
    if(path===root+"/settings"){
      if(!versions.has(provider.live))return missing();
      return {bindings:versions.get(provider.live).config.bindings,tail_consumers:[],logpush:false};
    }
    if(path==="/workers/workers/"+worker)return {name:worker,subdomain:{enabled:false,previews_enabled:false},
      logpush:false,tail_consumers:[],observability:{enabled:false,logs:{enabled:false,destinations:[]},
        traces:{enabled:false,destinations:[]}}};
    if(path===root+"/schedules"){
      if(body)provider.schedules=body;
      return {schedules:provider.schedules};
    }
    if(path===root+"/deployments"&&body){
      const result=provider.deploy(body.versions[0].version_id);
      return provider.response?provider.response(result):result;
    }
    if(path===root+"/deployments?per_page=100")return {deployments:structuredClone(provider.history)};
    if(path===web+"/deployments?per_page=100"){
      provider.onWebRead?.();
      return {deployments:[{versions:[{version_id:base.releaseVersion,percentage:100}]}]};
    }
    if(path===web+"/versions/"+base.releaseVersion)
      return {id:base.releaseVersion,resources:{script:{etag:base.workerTag},bindings:baseConfig.bindings}};
    if(path===web&&binary){
      const part=(name,data)=>'--test\r\nContent-Disposition: form-data; name="'+name+'"\r\n\r\n'+data+'\r\n';
      return Buffer.from(part("worker.mjs",modules.base)+part("health-web.mjs",modules.producer)+"--test--");
    }
    if(path===root&&binary)return Buffer.from(provider.corrupt?"bad":versions.get(provider.live).code);
    if((path===root||path===root+"/versions")&&body){
      const id=randomUUID(),config=JSON.parse(body.get("metadata"));
      versions.set(id,{config,code:await body.get("health.mjs").text()});
      if(path===root){provider.deploy(id);return {id:worker,etag:id}}
      return {id};
    }
    if(path.startsWith(root+"/versions/")){
      const id=path.split("/").at(-1);
      return version(id,versions.get(id).config);
    }
    if(path==="/zones?name=learnrudi.com")return [{name:"learnrudi.com",account:{id:"fixture"},id:"zone"}];
    if(path==="/zones/zone/email/sending/subdomains")return [{id:"sender",name:"notify.learnrudi.com",enabled:true}];
    if(path==="/zones/zone/email/sending/subdomains/sender/dns/status")return {status:"ready",errors:[]};
    throw Error("unexpected provider operation");
  }
  const recipient="responder-fixture@learnrudi.com";
  const context={operator:{api,email:"owner@example.invalid",account:"fixture"},modules,
    base,recipient,registeredAlternate:recipient,record:{state,save:patch=>Object.assign(state,patch)},approval:{
      providerReviewed:true,deliveryApproved:true,recipientHash:hash(recipient)}};
  const run=(action,n=0)=>operate(context,action,start+n*minute);
  const tick=async(n,missing=false)=>{
    const now=start+n*minute;
    const bindings=versions.get(provider.live).config.bindings;
    const env={HEALTH_STORE:storage,HEALTH_POLICY:bindings.find(b=>b.name==="HEALTH_POLICY").text,
      HEALTH_PROBE:{check:async()=>missing?null:({version:base.releaseVersion,release:modules.release,row:{
        service:"workspace",event:"workspace.probe",route:"workspace-api",status:200,time:now,
        reference:randomUUID().replaceAll("-",""),release:modules.release}})}};
    if(bindings.some(b=>b.name==="HEALTH_MAIL"))env.HEALTH_MAIL={send:async m=>{
      sent.push(m);return {messageId:"synthetic-"+sent.length};
    }};
    return runHealth({scheduledTime:now,cron},env,()=>now);
  };
  return {run,tick,context,sent,provider,state,writes};
}

test("approved sequence from bootstrap to capture, one pair, inbox verification, rollback and repeat denial",async t=>{
  const {run,tick,context,sent,provider,state,writes}=await fixture(t);
  await run("bootstrap");
  assert.equal(provider.rules[0].id,"existing");
  assert.equal(provider.rules[1].deleteObjectsTransition.condition.maxAge,604800);
  await assert.rejects(run("bootstrap"));
  await run("capture");
  await run("start");
  await assert.rejects(run("exercise"));
  await tick(1);await tick(2);
  assert.equal((await run("status",2)).ready,true);
  await run("exercise",2);
  await tick(3);
  assert.equal(sent.length,0);
  await tick(4);await tick(5);
  assert.equal(sent.length,2);
  assert.equal((await run("status",5)).pair,"acknowledged");
  await assert.rejects(run("exercise",5));
  await assert.rejects(run("deliver",5));
  Object.assign(context.approval,{inboxExercise:state.exerciseId,alertReceived:true,recoveryReceived:true,operationalApproval:true});
  await run("deliver",5);
  assert.equal(state.mode,"deliver");
  assert.equal(sent.length,2);
  const previous=writes.length;
  await run("status",5);
  assert.equal(writes.length,previous);
  await run("stop",6);
  await run("disarm",6);
  assert.equal(state.mode,"bootstrap");
  assert.deepEqual(provider.schedules,[]);
  assert.equal(provider.rules.length,2);
});

test("a new web version, even for the same build, needs two fresh observations before mail",async t=>{
  const {run,tick,context,sent}=await fixture(t);
  await run("bootstrap");
  await run("capture");
  await run("start");
  await tick(1);await tick(2);
  const first=await run("status",2);
  assert.equal(first.ready,true);
  assert.equal(first.version,context.base.releaseVersion);
  context.base.releaseVersion=randomUUID();
  const changed=await run("status",2);
  assert.equal(changed.current,false);
  assert.equal(changed.ready,false);
  await assert.rejects(run("exercise",2));
  await run("capture",2);
  await tick(3);
  assert.equal((await run("status",3)).ready,false);
  await assert.rejects(run("exercise",3));
  await tick(4);
  assert.equal((await run("status",4)).ready,true);
  await run("stop",4);
  assert.equal((await run("status",4)).ready,false);
  assert.equal(sent.length,0);
});

test("unexpected storage, schedule or an unverified package cannot be adopted",async t=>{
  const {run,provider,state}=await fixture(t);
  await run("bootstrap");
  const initial=provider.live;
  provider.public=true;
  await assert.rejects(run("capture"));
  provider.public=false;
  provider.schedules=[{cron:"0 * * * *"}];
  await assert.rejects(run("capture"));
  provider.schedules=[];
  provider.corrupt=true;
  await assert.rejects(run("capture"));
  assert.equal(provider.live,initial);
  assert.equal(state.version,initial);
});

test("a scheduled repin and rollback reuse only the confirmed pair after two fresh checks",async t=>{
  const {run,tick,context,sent,provider,state}=await fixture(t);
  await run("bootstrap");
  await run("capture");
  await run("start");
  await tick(1);await tick(2);
  await run("exercise",2);
  await tick(3);await tick(4);await tick(5);
  Object.assign(context.approval,{inboxExercise:state.exerciseId,alertReceived:true,recoveryReceived:true,operationalApproval:true});
  await run("deliver",5);
  const previous=context.base.releaseVersion;
  const pair=state.verifiedPair;
  await run("capture",5);
  for(const [version,n] of [[randomUUID(),6],[previous,10]]){
    context.base.releaseVersion=version;
    await run("capture",n);
    assert.equal(state.sourceVersion,version);
    await tick(n+1);
    await assert.rejects(run("deliver",n+1));
    await tick(n+2);
    await assert.rejects(run("exercise",n+2));
    context.approval.resumeVerifiedPair=false;
    await assert.rejects(run("deliver",n+2));
    context.approval.resumeVerifiedPair=true;
    context.record.save({verifiedPair:"unverified"});
    await assert.rejects(run("deliver",n+2));
    context.record.save({verifiedPair:pair});
    await run("deliver",n+2);
    await tick(n+3);await tick(n+4);
    assert.equal((await run("status",n+4)).ready,true);
    assert.equal(sent.length,2);
    assert.deepEqual(provider.schedules,[{cron}]);
  }
});

test("operator distinguishes a coverage gap from an application incident and reports safe cause codes",async t=>{
  const {run,tick,sent}=await fixture(t);
  await run("bootstrap");await run("capture");await run("start");
  await tick(1,true);
  const first=await run("status",1);
  assert.equal(first.ready,false);
  assert.equal(first.health,"gap");
  assert.equal(first.open,0);
  assert.equal(first.coverageOpen,false);
  assert.deepEqual(first.diagnostics,[{tick:start+minute,reason:"empty-result",health:"gap"}]);
  await tick(2);await tick(3);
  const good=await run("status",3);
  assert.equal(good.ready,true);
  assert.deepEqual(good.diagnostics,first.diagnostics);
  assert.equal(sent.length,0);
});

for(const when of ["before switching","before saving"]){
  test("a collector change during web verification stops publication "+when,async t=>{
    for(const sameVersion of [false,true]){
      const {run,state,provider,writes}=await fixture(t);
      await run("bootstrap");
      const previous=structuredClone(state);
      writes.length=0;
      let other;
      provider.onWebRead=()=>{
        const expected=when==="before switching"?1:2;
        if(writes.length===expected&&!other)other=provider.deploy(sameVersion?provider.live:randomUUID());
      };
      await assert.rejects(run("capture"));
      assert.ok(other);
      assert.deepEqual(provider.history[0],other);
      assert.deepEqual(state,previous);
      assert.equal(writes.filter(p=>p.endsWith("/deployments")).length,when==="before switching"?0:1);
    }
  });
}

test("a failed collector check cannot undo an unconfirmed or intervening deployment",async t=>{
  for(const change of [()=>({}),r=>({...r,id:randomUUID()}),
    r=>({...r,versions:[{version_id:randomUUID(),percentage:100}]}),
    r=>({...r,versions:[{...r.versions[0],percentage:50}]}),
    (r,p)=>{p.deploy(p.live);return r},
    (r,p)=>{p.history[1].id=randomUUID();return r}]){
    const {run,state,provider,writes}=await fixture(t);
    await run("bootstrap");
    const previous=structuredClone(state);
    writes.length=0;
    provider.corrupt=true;
    provider.response=r=>change(r,provider);
    await assert.rejects(run("capture"));
    assert.equal(writes.filter(p=>p.endsWith("/deployments")).length,1);
    assert.deepEqual(state,previous);
  }
});

test("a plan cannot authorize a collector that was redeployed before apply",async t=>{
  const {run,state,provider,context,writes}=await fixture(t);
  await run("bootstrap");
  context.plannedCollector=provider.history[0].id;
  provider.deploy(state.version);
  writes.length=0;
  await assert.rejects(run("capture"));
  assert.deepEqual(writes,[]);
});

test("a redeployment during final collector validation cannot leave a successful receipt",async t=>{
  const {run,state,provider,context,writes}=await fixture(t);
  await run("bootstrap");
  const previous=structuredClone(state),api=context.operator.api;
  writes.length=0;
  let changed,checks=0;
  context.operator.api=async(path,options)=>{
    const value=await api(path,options);
    if(path.endsWith("/settings")&&writes.length===2&&++checks===2)
      changed=provider.deploy(provider.live);
    return value;
  };
  await assert.rejects(run("capture"));
  assert.deepEqual(state,previous);
  assert.deepEqual(provider.history[0],changed);
  assert.equal(writes.length,2);
});

test("a collector conflict cannot be erased by a later stale read",async t=>{
  for(const at of [2,3,4,5]){
    const {run,state,provider,context,writes}=await fixture(t);
    await run("bootstrap");
    const previous=structuredClone(state),api=context.operator.api;
    writes.length=0;
    let stale,reads=0,foreign;
    context.operator.api=async(path,options)=>{
      if(path==="/workers/scripts/"+worker+"/deployments?per_page=100"&&writes.length===2){
        if(stale)return stale;
        if(++reads===at){
          stale=await api(path,options);
          foreign=provider.deploy(at===5?provider.live:randomUUID());
        }
      }
      return api(path,options);
    };
    await assert.rejects(run("capture"));
    assert.ok(foreign);
    assert.deepEqual(provider.history[0],foreign);
    assert.equal(writes.length,2);
    assert.deepEqual(state,previous);
  }
});

test("an uncertain receipt write or readback requires reconciliation without another switch",async t=>{
  for(const persisted of [false,true]){
    const {run,state,provider,context,writes}=await fixture(t);
    await run("bootstrap");
    const previous=state.version,save=context.record.save;
    writes.length=0;
    context.record.save=patch=>{
      if(persisted)save(patch);
      throw Error("simulated receipt failure");
    };
    await assert.rejects(run("capture"),/reconcile/i);
    assert.equal(writes.length,2);
    assert.notEqual(provider.live,previous);
    assert.equal(state.version,persisted?provider.live:previous);
  }
});

test("disarm approval is bound to the exact collector deployment",async t=>{
  const {planCollector}=await import("../health-operator.mjs");
  const {run,state,provider,context,writes}=await fixture(t);
  await run("bootstrap");
  await run("capture");
  const plan=()=>planCollector(context.operator.api,"disarm",state.version);
  context.plannedCollector=await plan();
  assert.equal(context.plannedCollector,provider.history[0].id);
  provider.deploy(state.version);
  assert.notEqual(await plan(),context.plannedCollector);
  writes.length=0;
  await assert.rejects(run("disarm"));
  assert.deepEqual(writes,[]);
});

for(const action of ["capture","disarm"]){
  test(action+" stops on the first collector conflict before a stale read can permit upload",async t=>{
    const {run,state,provider,context,writes}=await fixture(t);
    await run("bootstrap");
    if(action==="disarm")await run("capture");
    const old=structuredClone(provider.history),previous=structuredClone(state);
    context.plannedCollector=old[0].id;
    const other=provider.deploy(state.version);
    writes.length=0;
    const api=context.operator.api;
    let reads=0;
    context.operator.api=(path,options)=>{
      if(path==="/workers/scripts/"+worker+"/deployments?per_page=100"&&++reads>1)
        return {deployments:old};
      return api(path,options);
    };
    await assert.rejects(run(action));
    assert.equal(reads,1);
    assert.deepEqual(writes,[]);
    assert.deepEqual(provider.history[0],other);
    assert.deepEqual(state,previous);
  });
}
