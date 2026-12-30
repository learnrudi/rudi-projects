import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {schema,seed} from "../stage-data.mjs";
import {sqliteAdapter} from "../relationships-drill.mjs";
import {workspaceFrom} from "../invite-sender.mjs";
import {hash} from "../stage-candidate.mjs";
import {failure,probe,retentionMs} from "../monitor-events.mjs";
import {webProducer,syntheticRead,healthyList} from "../health-source.mjs";
import {ingest,runHealth} from "../health-collector.mjs";
import {deliver,transition} from "../health-delivery.mjs";
import {healthModules,sourceConfig,collectorPackage,verifyHealthBindings} from "../health-package.mjs";

const minute=60_000,start=Math.floor(Date.now()/minute)*minute;
const modules=await healthModules(),{release}=modules;
const actor="workspace-monitor-test@learnrudi.com",recipient="responder-fixture@learnrudi.com";
const sample="w-"+"1".repeat(64),issuer="https://fixture.cloudflareaccess.com";
const previous=crypto.randomUUID(),version=crypto.randomUUID(),deployment="1".repeat(32);
const root="health/v1/"+deployment+"/";
const identity={CLIENT:"rudi",HOST:"rudi-projects.learnrudi.com",WORKSPACE_DOMAIN:"learnrudi.com",
  ACCESS_ISSUER:issuer,ACCESS_AUD:"editor",WORKSPACE_AUD:"online",WORKSPACE_OWNER:"owner-fixture@learnrudi.com"};
const config={main_module:"worker.mjs",compatibility_date:"2026-08-01",
  bindings:Object.entries(identity).map(([name,text])=>({type:"plain_text",name,text}))};
const live={worker:"rudi-projects",digest:hash(modules.base)};
const approval={target:live.worker,previous,collector:"rudi-workspace-health-web",bucket:"rudi-workspace-health-web-events",
  base:live.digest,producer:hash(modules.producer),monitor:hash(modules.monitor),configuration:hash(JSON.stringify(config)),
  expires:start+10*minute,start,actor,sample,mode:"capture",sourceVersion:version,deployment,
  };
const proof={sourceVersion:version,webDigest:approval.producer,bucket:approval.bucket,
  restricted:true,retentionSeconds:604800,providerReviewed:true,privateOnly:true};
const mailProof={...proof,verifiedResponder:recipient,registeredAlternate:recipient,
  sender:workspaceFrom,senderReady:true,captureVerified:true,pairVerified:true,inboxConfirmed:true,operationalApproval:true,verifiedRelease:release};
const mail={...approval,mode:"deliver",recipient,sendFrom:start,deliveryApproved:true};

test("separate packages pin the measured source, reviewed target, private storage and optional sender",async()=>{
  const source=sourceConfig(config);
  assert.deepEqual(source.bindings.slice(0,config.bindings.length),config.bindings);
  assert.deepEqual(source.bindings.slice(-2).map(b=>b.name),["HEALTH_SINK","HEALTH_VERSION"]);
  assert.throws(()=>sourceConfig(source));
  assert.throws(()=>sourceConfig({...config,bindings:config.bindings.slice(1)}));
  assert.ok(!modules.base.includes("HEALTH_SINK"));
  const capture=collectorPackage(modules,proof,approval,start);
  assert.equal(capture.config.bindings.some(b=>b.type==="send_email"),false);
  const sending=collectorPackage(modules,mailProof,mail,start).config.bindings;
  assert.deepEqual(sending.find(b=>b.type==="send_email").allowed_destination_addresses,[recipient]);
  verifyHealthBindings(sending,structuredClone(sending));
  const changed=structuredClone(sending);
  changed.find(b=>b.type==="send_email").allowed_destination_addresses.push(actor);
  assert.throws(()=>verifyHealthBindings(changed,sending));
  for(const change of [{target:"portal"},{target:"owner-mcp"},{target:"read-mcp"},
    {producer:"other"},{expires:start}])
    assert.throws(()=>collectorPackage(modules,proof,{...approval,...change},start));
  for(const change of [{sourceVersion:previous},{privateOnly:false},{restricted:false},
    {retentionSeconds:1},{providerReviewed:false},{senderReady:false},{registeredAlternate:actor}])
    assert.throws(()=>collectorPackage(modules,{...mailProof,...change},mail,start));
  for(const change of [{deliveryApproved:false},{recipient:actor},{sendFrom:start-1},{mode:"unknown"}])
    assert.throws(()=>collectorPackage(modules,mailProof,{...mail,...change},start));
});

async function storage(t){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {}",r2Buckets:["TEST"],
    compatibilityDate:"2026-08-01",outboundService(){throw Error("No network")} }));
  t.after(()=>mf.dispose());
  return mf.getR2Bucket("TEST");
}
function event(time,status=503,route="workspace-api"){
  return {event:status===200?probe:failure,reference:crypto.randomUUID().replaceAll("-",""),
    service:"workspace",release,time,route,status};
}
function simulation(files,mode="deliver"){
  const sent=[];
  const p=collectorPackage(modules,mailProof,mode==="deliver"?mail:approval,start).config
    .bindings.find(b=>b.name==="HEALTH_POLICY").text;
  const env={HEALTH_STORE:files,HEALTH_POLICY:p};
  if(mode==="deliver")env.HEALTH_MAIL={async send(value){sent.push(value);return {messageId:"ok-"+sent.length}}};
  const run=async(n,status=200,change={})=>{
    const now=start+n*minute;
    const source={async check(){return status?{version,release,row:event(now,status),...change}:null}};
    return runHealth({scheduledTime:now,cron:"* * * * *"},{...env,HEALTH_PROBE:source},()=>now);
  };
  return {env,sent,run,read:async()=>await (await files.get(root+"current")).json()};
}

test("live adapter on synthetic storage survives replay, fourth failure, gaps and seven-day expiry",async t=>{
  const files=await storage(t),{run,read,sent}=simulation(files);
  await files.put("other/keep","unrelated");
  for(const n of [0,1,2,3])await run(n,503);
  assert.equal(sent.length,1);
  assert.equal(await run(3,503),"duplicate");
  assert.equal(await run(4,200,{version:previous}),"drift");
  assert.equal(await run(5,null),"gap");
  await run(6);
  await run(7);
  assert.equal(sent.length,1);
  await run(8);
  assert.equal(sent.length,2);
  assert.equal((await read()).streams.length,0);
  assert.match(sent[0].subject,/alert/);
  assert.match(sent[1].subject,/recovery/);
  for(const message of sent){
    assert.equal(message.from,workspaceFrom);
    assert.equal(message.to,recipient);
    assert.doesNotMatch(message.text,/@|https:|fixture|\[TEST\]/);
  }
  const first=await files.list({prefix:root+"events/"+start+"-"});
  assert.equal(first.objects.length,1);
  const restarted=simulation(files);
  await restarted.run(9);
  assert.equal(restarted.sent.length,0);
  await restarted.run(retentionMs/minute,null);
  assert.equal(await files.head(first.objects[0].key),null);
  assert.ok((await files.list({prefix:root+"events/"+(start+minute)+"-"})).objects.length);
  await restarted.run(retentionMs/minute+11,null);
  assert.deepEqual((await restarted.read()).pending,[]);
  assert.equal((await files.list({prefix:root+"receipts/"})).objects.length,0);
  assert.equal((await files.list({prefix:root+"provider/"})).objects.length,0);
  assert.ok(await files.head("other/keep"));
});

test("strict intake excludes raw data, stale sources and forged successes, reads cannot recover a save",async t=>{
  const files=await storage(t),{env,run,read}=simulation(files,"capture");
  const row=event(start,503,"save");
  for(const patch of [{url:"private"},{status:200,event:probe},{service:"portal"},
      {release:"a".repeat(20)},{time:start-1},{time:start+1}])
    assert.equal(await ingest(env,version,{...row,...patch},start),false);
  assert.equal(await ingest(env,previous,row,start),false);
  assert.equal(await ingest(env,version,row,start+30000),false);
  assert.equal(await ingest(env,version,row,start),true);
  assert.equal(await ingest(env,version,row,start),false);
  for(const status of [409,413,503,503])await ingest(env,version,event(start,status,"save"),start);
  for(const i of [0,1,2,3])await run(i);
  const state=await read();
  assert.equal(state.history.length,1);
  assert.equal(state.history[0].route,"save");
  assert.equal(state.streams[0][1].open,true);
  assert.equal((await files.list({prefix:root+"receipts/"})).objects.length,0);
  await run(retentionMs/minute+5,null);
  assert.equal((await read()).active.save.time,null);
});

test("concurrent delivery reserves once, a missing provider receipt holds both events",async t=>{
  const files=await storage(t),{env}=simulation(files);
  const policy={...JSON.parse(env.HEALTH_POLICY),root};
  const active={};
  const first=await transition(deployment,{...event(start),event:"alert"},active);
  const recovery=await transition(deployment,{event:"recovered",service:"workspace",route:first.route,
    time:start+minute,release},active);
  let attempts=0;
  env.HEALTH_MAIL.send=async()=>{attempts++;throw Error("private transport failure")};
  const send=()=>deliver(env,policy,first,start);
  assert.deepEqual(await Promise.all([send(),send()]),["review","review"]);
  assert.equal(await send(),"review");
  assert.equal(await deliver(env,policy,recovery,start+minute),"held");
  assert.equal(await deliver(env,policy,{...first,service:"owner-mcp"},start),"held");
  assert.equal(await deliver(env,policy,{...first,time:start+1},start+1),"held");
  assert.equal(attempts,1);
});

test("private no-argument list proves the production D1 query with isolated rows and the R2 gate",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for(const sql of schema())db.exec(sql);
  await seed((sql,args)=>db.prepare(sql).run(...args));
  let fault=false;
  const env={...identity,DB:sqliteAdapter(db),FILES:{async get(){if(fault)throw Error("hidden");return null}},
    HEALTH_VERSION:{id:version}};
  const result=await syntheticRead(env,release);
  assert.equal(result?.row.status,200);
  assert.doesNotMatch(JSON.stringify(result),/sample|synthetic|@|https:|w-/i);
  assert.equal(await syntheticRead({...env,STAGE_DB:{}},release),null);
  const plan={slug:sample,role:"viewer",name:"Synthetic health check",total:1,done:1};
  const data={plans:[plan],creator:false,email:"synthetic@example.invalid"};
  assert.equal(healthyList({status:200,data}),true);
  for(const change of [{creator:true},{workspaces:[{}]},{plans:[{...plan,role:"owner"}]},{plans:[plan,plan]}])
    assert.equal(healthyList({status:200,data:{...data,...change}}),false);
  fault=true;
  const failed=await syntheticRead(env,release);
  assert.equal(failed.row.status,503);
  assert.doesNotMatch(JSON.stringify(failed),/hidden|@/);
});

test("producer forwards only bounded failure metadata without changing responses or scheduled work",async()=>{
  const row=event(start);
  const request=new Request("https://workspace.learnrudi.com/workspace/api?private=yes",{method:"POST",body:"hidden"});
  const response=new Response(null,{status:503,headers:{"X-Workspace-Reference":row.reference}});
  const received=[],pending=[];
  const ctx={waitUntil:p=>pending.push(p)};
  const env={...identity,HEALTH_VERSION:{id:version},HEALTH_SINK:{async record(id,input){
    received.push({id,input});throw Error("offline");
  }}};
  const app=webProducer({fetch(req,base){assert.deepEqual(base,identity);return response},
    scheduled(e,base){assert.deepEqual(base,identity);return "preserved"}},release);
  assert.equal(await app.fetch(request,env,ctx),response);
  await Promise.all(pending);
  assert.equal(received[0].input.reference,row.reference);
  assert.equal(received[0].id,version);
  assert.doesNotMatch(JSON.stringify(received),/hidden|private|@|https:/);
  assert.equal(app.scheduled({},env,ctx),"preserved");
});

test("a missing probe cannot silence independently observed failures or generate recovery",async t=>{
  const files=await storage(t),{env,run,sent,read}=simulation(files);
  for(let i=0;i<3;i++)assert.equal(await ingest(env,version,event(start+i),start+i),true);
  await run(1,null);
  assert.equal(sent.length,1);
  assert.equal((await read()).gaps,1);
  await run(2,null);
  assert.equal((await read()).gaps,2);
  assert.equal(sent.length,1);
  assert.equal((await read()).streams[0][1].open,true);
});

test("one explicitly labeled pair and no production mail until distinct approvals and inbox proof",async t=>{
  const files=await storage(t);
  const exerciseId="4".repeat(32);
  const entry=collectorPackage(modules,{...mailProof,exerciseUnused:true},{...mail,mode:"exercise",exerciseId},start);
  for(const patch of [{pairVerified:false},{operationalApproval:false},{inboxConfirmed:false},{verifiedRelease:"bad"}])
    assert.throws(()=>collectorPackage(modules,{...mailProof,...patch},mail,start));
  const {env,sent}=simulation(files);
  env.HEALTH_POLICY=entry.config.bindings.find(b=>b.name==="HEALTH_POLICY").text;
  const run=n=>{
    const now=start+n*minute;
    return runHealth({scheduledTime:now,cron:"* * * * *"},{...env,HEALTH_PROBE:{
      check:async()=>({version,release,row:event(now,200)})}},()=>now);
  };
  assert.equal(await run(0),"held");
  assert.equal(await run(1),"pair-accepted");
  assert.equal(await run(2),"duplicate");
  assert.equal(await run(11),"held");
  assert.deepEqual(sent.map(m=>m.subject),["alert","recovery"].map(kind=>"[TEST] RUDI Workspace "+kind+" · "+exerciseId));
  assert.ok(sent.every(m=>m.to===recipient&&!m.text.includes("Three server failures")));
});

test("a late success cannot close an incident across a current gap, newer failure or missed minute",async t=>{
  const files=await storage(t),{env,run,read,sent}=simulation(files);
  for(let i=0;i<3;i++)await ingest(env,version,event(start+i),start+i);
  await run(1);await run(2);
  await run(3,null);
  await run(4);await run(5);
  await run(6,503);
  await run(7);await run(8);
  await run(10);
  assert.equal((await read()).streams[0][1].open,true);
  assert.equal((await read()).missed,1);
  assert.equal(sent.length,1);
  await run(11);await run(12);
  assert.equal(sent.length,2);
  assert.match(sent[1].subject,/recovery/);
});

test("the same provider acknowledgment cannot confirm a second incident or authorize its recovery",async t=>{
  const files=await storage(t),{env}=simulation(files);
  const policy={...JSON.parse(env.HEALTH_POLICY),root};
  const active={};
  let attempts=0;
  env.HEALTH_MAIL.send=async()=>{attempts++;return {messageId:"same"}};
  const alert=async n=>transition(deployment,{...event(start+n),event:"alert"},active);
  assert.equal(await deliver(env,policy,await alert(0),start),"accepted");
  const next=await alert(1);
  assert.equal(await deliver(env,policy,next,start+1),"review");
  assert.equal(await deliver(env,policy,next,start+1),"review");
  const recovery=await transition(deployment,{event:"recovered",service:"workspace",route:next.route,
    time:start+minute,release},active);
  assert.equal(await deliver(env,policy,recovery,start+minute),"held");
  assert.equal(attempts,2);
});
