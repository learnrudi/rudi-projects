import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";
import {workerBundle} from "../bundle.mjs";
import {simulator} from "../local.mjs";
import {sampleOrigin,sampleOwner} from "../sandbox.mjs";
import {advance} from "../stage-health.mjs";
import {failure,probe,retentionMs} from "../monitor-events.mjs";

const prefix="stage-health/v1/",current=prefix+"current",minute=60_000;
const build="a".repeat(40),cron="* * * * *";
async function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),"stage-health-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,"worker.mjs");
  writeFileSync(path,await workerBundle());
  const app=(await import(pathToFileURL(path))).default;
  const {mf,db}=await simulator();
  t.after(()=>mf.dispose());
  const files=await mf.getR2Bucket("STAGE_FILES");
  const env={STAGE_FILES:files,STAGE_DB:db,STAGE_BUILD:build,STAGE_OWNER:sampleOwner,
    STAGE_ISSUER:"https://local.cloudflareaccess.com",STAGE_AUD:"sample"};
  const start=Math.floor(Date.now()/minute)*minute;
  let clock=start;
  t.mock.method(Date,"now",()=>clock);
  const run=async(n,bindings=env,expression=cron)=>{
    clock=start+n*minute;
    await app.scheduled({scheduledTime:clock,cron:expression},bindings);
    return (await files.get(current))?.json();
  };
  return {files,env,app,start,run};
}

test("deployed scheduler shape reads the seeded sample, suppresses repeats and expires only its history",async t=>{
  const {files,env,start,run}=await fixture(t);
  for(const change of [{STAGE_BUILD:"local"},{STAGE_DRILL:"enabled"},{DB:{}},{MAIL:{}},{STAGE_DB:null}])
    assert.equal(await run(0,{...env,...change}),undefined);
  assert.equal(await run(0,env,"* * 1 * *"),undefined);
  const good=await run(0);
  assert.equal(good.healthy,true);
  assert.equal(good.build,build);
  assert.match(good.release,/^[a-f0-9]{20}$/);
  const broken={...env,STAGE_DB:{prepare(){throw Error("private-fixture@example.org")}}};
  assert.deepEqual(await run(0,broken),good);
  for(const n of [1,2,3,4])assert.equal((await run(n,broken)).healthy,false);
  const open=await run(5);
  assert.deepEqual(open.changes.map(c=>c.event),["alert"]);
  assert.equal(open.changes[0].time,start+3*minute);
  assert.deepEqual((await run(6)).changes,open.changes);
  const closed=await run(7);
  assert.deepEqual(closed.changes.map(c=>c.event),["alert","recovered"]);
  assert.equal(closed.streams.length,0);
  assert.doesNotMatch(JSON.stringify(closed),/private-fixture|@|Sample launch|owner|https:/);
  const outside="stage-drills/v1/untouched";
  await files.put(outside,"claimed");
  const first=prefix+"events/"+start+"-check";
  assert.ok(await files.head(first));
  await run(retentionMs/minute);
  assert.equal(await files.head(first),null);
  assert.ok(await files.head(prefix+"events/"+(start+minute)+"-check"));
  const expired=await run(retentionMs/minute+10);
  assert.deepEqual(expired.changes,[]);
  assert.equal(await (await files.get(outside)).text(),"claimed");
});

test("a missing sample is unhealthy and no untrusted request can invoke the internal list",async t=>{
  const {app,env,run,files}=await fixture(t);
  assert.equal((await run(0)).healthy,true);
  await env.STAGE_DB.prepare("UPDATE projects SET active=0 WHERE slug=?").bind("w-"+"1".repeat(64)).run();
  assert.equal((await run(1)).healthy,false);
  const path=sampleOrigin+"/workspace/plans/w-"+"1".repeat(64);
  const pending=[];
  const send=bindings=>app.fetch(new Request(path,{method:"POST",body:"private-value",
    headers:{Origin:sampleOrigin,"Content-Type":"application/json","X-Workspace-Reference":"a".repeat(32)}}),
    bindings,{waitUntil:p=>pending.push(p)});
  const denied=await send(env);
  assert.equal(denied.status,401);
  await Promise.all(pending);
  const page=await files.list({prefix:prefix+"events/",include:["customMetadata"]});
  const captures=page.objects.map(item=>JSON.parse(item.customMetadata.data));
  const rejection=captures.find(row=>row.status===401);
  assert.equal(rejection.route,"save");
  assert.equal(rejection.kind,"access");
  assert.equal(rejection.reference,denied.headers.get("X-Workspace-Reference"));
  assert.notEqual(rejection.reference,"a".repeat(32));
  assert.doesNotMatch(JSON.stringify(captures),/@|private-value|workspace\/plans|https:|Assertion/);
  const down=await send({...env,STAGE_FILES:{async get(){throw Error("private")},async head(){throw Error("offline")}}});
  assert.equal(down.status,503);
  await Promise.all(pending);
});

test("different builds, replayed failures and reads of another route cannot confirm a save recovery",()=>{
  const base=Date.now(),make=(n,event,route="save",release="a".repeat(20))=>({
    event,route,service:"workspace",release,time:base+n*minute,
    status:event===failure?503:200,reference:String(n).padStart(32,"0")});
  const a=advance(null,[make(0,failure),make(0,failure),make(1,failure)],base+minute);
  assert.equal(a.changes.length,0);
  const b=advance(a,[make(2,failure),make(3,probe,"workspace-api"),make(4,probe,"workspace-api"),
    make(5,probe),make(6,probe,"save","b".repeat(20))],base+6*minute);
  assert.deepEqual(b.changes.map(c=>c.event),["alert"]);
  const c=advance(b,[],base+retentionMs+10*minute);
  assert.deepEqual(c.changes,[]);
  assert.equal(c.streams[0][1].open,true);
  assert.equal(c.streams[0][1].probe,null);
  assert.equal(c.streams[0][1].last,-1);
});

test("retry finishes a failed checkpoint once and keeps the original failed observation",async t=>{
  const {env,run,files}=await fixture(t);
  const interrupted={
    get:key=>files.get(key),
    list:options=>files.list(options),
    put(key,...args){
      if(key===current)throw Error("checkpoint unavailable");
      return files.put(key,...args);
    }
  };
  const broken={...env,STAGE_FILES:interrupted,STAGE_DB:{prepare(){throw Error("sample unavailable")}}};
  await assert.rejects(run(0,broken),/checkpoint unavailable/);
  assert.equal(await files.head(current),null);
  assert.equal((await run(0)).healthy,false);
  assert.equal((await files.list({prefix:prefix+"events/"})).objects.length,1);
  const next=await run(1);
  assert.equal(next.healthy,true);
  assert.equal(next.streams[0][1].recent.length,1);
});
