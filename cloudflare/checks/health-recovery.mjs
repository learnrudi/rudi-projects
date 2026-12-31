import assert from "node:assert/strict";
import test from "node:test";
import {randomUUID} from "node:crypto";
import {hash} from "../stage-candidate.mjs";
import {bucket,worker,operate,recoveryProof} from "../health-controls.mjs";
import {healthModules} from "../health-package.mjs";

const modules=await healthModules();
const now=Date.now(),start=now-7200000;
const stamp=offset=>new Date(start+offset).toISOString();
const path="/workers/scripts/"+worker,files="/r2/buckets/"+bucket,web="/workers/scripts/rudi-projects";
const service="/workers/workers/"+worker,route="/zones/owner/workers/routes";
const version=randomUUID(),deployment=randomUUID(),email="operator@example.invalid",account="fixture";
const identity=hash(JSON.stringify([account,email,worker,bucket]));
const privateSub={enabled:false,previews_enabled:false};
const modulePart='--fixture\r\nContent-Disposition: form-data; name="health.mjs"\r\n\r\n'+modules.bootstrap;
const payload=Buffer.from(modulePart+"\r\n--fixture--\r\n");
function fixture(){
  const state={key:identity,deployment:"1".repeat(32),start,created:stamp(1147)};
  const metadata={created_on:stamp(5633),author_email:email,source:"api",has_preview:true};
  const item={id:version,number:1,metadata};
  const config={compatibility_date:"2026-08-01",compatibility_flags:[],bindings:[],logpush:false,tail_consumers:[]};
  const script={etag:"b".repeat(64),handlers:["scheduled"],named_handlers:[{name:"Diagnostics",handlers:["record"]}]};
  const active={id:deployment,author_email:email,created_on:stamp(5633),source:"api",strategy:"percentage",
    versions:[{version_id:version,percentage:100}]};
  const references={workers:[],domains:[],queues:[],durable_objects:[],dispatch_namespace_outbounds:[]};
  const obs={enabled:false,logs:{enabled:false,invocation_logs:true,persist:true,destinations:[]},
    traces:{enabled:false,persist:true,destinations:[]}};
  const sources={
    [files]:{name:bucket,creation_date:state.created},[files+"/domains/managed"]:{enabled:false},
    [files+"/domains/custom"]:{domains:[]},[files+"/objects?limit=1"]:[],
    [files+"/lifecycle"]:{rules:[{id:"workspace-health-seven-days",enabled:true,
      conditions:{prefix:"health/v1/"+state.deployment+"/"},deleteObjectsTransition:{condition:{type:"Age",maxAge:604800}}}]},
    [service]:{name:worker,id:"a".repeat(32),created_on:stamp(5633),deployed_on:stamp(5633),
      subdomain:{...privateSub},references,observability:obs,logpush:false,tail_consumers:[]},
    [path+"/settings"]:config,[path+"/subdomain"]:{...privateSub},[path+"/schedules"]:{schedules:[]},
    [path+"/versions?per_page=100"]:{items:[structuredClone(item)]},
    [path+"/versions/"+version]:{...item,resources:{script,script_runtime:{compatibility_date:config.compatibility_date},bindings:[]}},
    [path+"/deployments?per_page=100"]:{deployments:[active]},[path]:payload,
    [web+"/deployments?per_page=100"]:{deployments:[{versions:[{version_id:"web",percentage:100}]}]},
    [web+"/versions/web"]:{id:"web",resources:{script:{etag:"reviewed"},bindings:[]}},
    ["/workers/domains"]:[],[route]:[],["/zones?name=learnrudi.com"]:[{id:"owner",name:"learnrudi.com",status:"active",account:{id:account}}]
  };
  let saved=0;
  const writes=[];
  async function api(name,options){
    if(options?.method||options?.body)writes.push(name);
    assert.ok(Object.hasOwn(sources,name),"unexpected operation "+name);
    return structuredClone(sources[name]);
  }
  const record={state,save(patch){saved++;Object.assign(state,patch)}};
  const base={live:true,workspaceActive:true,releaseVersion:"web",workerTag:"reviewed"};
  const ctx={operator:{account,email,api},modules,base,record,approval:{reconcileOnly:true}};
  const run=()=>operate(ctx,"recover",now);
  return {sources,ctx,run,writes,state,obs,get saved(){return saved}};
}

test("a separately pinned first upload can complete only its private receipt, once",async()=>{
  const f=fixture(),snapshot=structuredClone(f.state);
  const p=await recoveryProof(f.ctx,now);
  assert.equal(f.saved,0);
  await assert.rejects(f.run());
  f.ctx.approval.recovery=p.recovery;
  f.ctx.approval.reconcileOnly=false;
  await assert.rejects(f.run());
  f.ctx.approval.reconcileOnly=true;
  await f.run();
  assert.deepEqual(f.state,{...snapshot,version,tag:"b".repeat(64),bindings:hash("[]"),mode:"bootstrap",scheduled:false});
  await assert.rejects(f.run());
  await assert.rejects(operate(f.ctx,"bootstrap",now));
  assert.equal(f.saved,1);
  assert.deepEqual(f.writes,[]);
});

test("effective logging and tracing must be explicitly disabled even with a quiet legacy response",async()=>{
  for(const mutate of [
    f=>delete f.sources[service].observability,f=>delete f.obs.logs.enabled,f=>delete f.obs.traces.enabled,
    f=>f.obs.enabled=true,f=>f.obs.logs.enabled=true,f=>f.obs.traces.enabled=true,
    f=>f.obs.logs.destinations.push("other"),f=>f.obs.traces.destinations.push("other"),
    f=>f.sources[service].logpush=true,f=>f.sources[service].tail_consumers.push("other"),
    f=>f.sources[path+"/settings"].observability={enabled:true},
    f=>f.sources[path+"/settings"].tail_consumers.push("other")
  ]){
    const f=fixture();
    mutate(f);
    await assert.rejects(recoveryProof(f.ctx,now));
    assert.equal(f.saved,0);
    assert.deepEqual(f.writes,[]);
  }
});

test("foreign, live, changed, stale and incomplete receivers never qualify",async()=>{
  for(const mutate of [
    (s,f)=>f.state.key="other",(s,f)=>f.state.exerciseId="spent",(s,f)=>f.ctx.operator.email="other",
    (s,f)=>f.ctx.base.releaseVersion="other",s=>s[web+"/versions/web"].resources.bindings.push({name:"HEALTH_SINK"}),
    s=>s[files].creation_date=stamp(3000),s=>s[files+"/objects?limit=1"].push({}),
    s=>s[files+"/domains/managed"].enabled=true,s=>s[files+"/domains/custom"].domains.push({}),
    s=>s[files+"/lifecycle"].rules[0].enabled=false,s=>s[service].name="other",
    s=>s[service].references.workers.push("other"),s=>s[service].subdomain.enabled=true,
    s=>s[path+"/subdomain"].previews_enabled=true,s=>s[route].push({script:worker}),
    s=>s["/workers/domains"].push({service:worker}),s=>s[path+"/schedules"].schedules.push({cron:"* * * * *"}),
    s=>s[path+"/settings"].bindings.push({}),s=>s[path+"/versions/"+version].resources.bindings.push({}),
    s=>s[path+"/versions?per_page=100"].items.push({}),s=>s[path+"/deployments?per_page=100"].deployments.push({}),
    s=>s[path+"/deployments?per_page=100"].deployments[0].versions[0].percentage=99,
    s=>s[path+"/versions?per_page=100"].items[0].metadata.author_email="other",
    s=>s[path+"/versions/"+version].resources.script.handlers.push("fetch"),
    s=>s[service].created_on=stamp(72000),s=>s[path]=Buffer.from(modulePart+"more\r\n--fixture--\r\n"),
    s=>s[path]=Buffer.concat([payload,payload]),s=>s[path]=Buffer.from(modules.bootstrap)
  ]){
    const f=fixture();
    mutate(f.sources,f);
    await assert.rejects(recoveryProof(f.ctx,now));
    assert.equal(f.saved,0);
    assert.deepEqual(f.writes,[]);
  }
});

test("recovery requires the original private fingerprint and a matching final history read",async()=>{
  const f=fixture(),{ctx}=f;
  const {recovery}=await recoveryProof(ctx,now);
  ctx.approval.recovery=hash("other");
  await assert.rejects(f.run());
  ctx.approval.recovery=recovery;
  const get=ctx.operator.api;
  let reads=0;
  ctx.operator.api=async(...args)=>{
    const response=await get(...args);
    if(args[0]===path+"/versions?per_page=100"&&++reads===2)response.items.push({});
    return response;
  };
  await assert.rejects(f.run());
  assert.equal(reads,2);
  assert.equal(f.saved,0);
  assert.deepEqual(f.writes,[]);
});
