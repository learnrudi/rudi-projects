import test from "node:test";
import assert from "node:assert/strict";
import {retainTaskLinks} from "../../src/plan.mjs";
import {projectsExample} from "../../scripts/projects-example.mjs";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {initialFeed as target,prepareLog} from "../activity-operator.mjs";
import {database,sync,cadence} from "../github.mjs";
import {decompose,storeFiles} from "../storage.mjs";

const {slug,repo,repoId}=target;
const path="/projects/"+slug;
const feedFor=merges=>({version:1,repo,repoId,branch:"main",merges});
function pull(number,merged_at="2026-12-22T04:45:37Z"){
  return {number,state:"closed",merged_at,updated_at:merged_at,title:"Work "+number,
    html_url:"https://github.com/"+repo+"/pull/"+number,merge_commit_sha:"a".repeat(40),
    base:{ref:"main",repo:{id:repoId,full_name:repo}}};
}
async function setup(t,feed){
  const app=await fixture(feed);
  t.after(app.dispose);
  const {db,bucket,send}=app;
  const input=projectsExample();
  input.tasks[0].notes="Private marker";
  const {document,files}=await decompose(input,slug);
  await storeFiles(bucket,files);
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,'rudi','first',?,1)").bind(slug,document).run();
  await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
  await prepareLog((sql,params=[])=>database(db).rows(sql,params),owner);
  const request=(suffix="",email=owner,body)=>send(path+suffix,email,body,origin,"pilot");
  const load=async()=>db.prepare("SELECT document,revision FROM projects WHERE slug=?").bind(slug).first();
  const check=async(list,io=database(db))=>sync(io,target,owner,async()=>Response.json(feedFor(list)),false,Date.parse("2091-01-01"));
  return {...app,input,load,request,check};
}

test("scheduled import, Eastern dates, replay, durable activity and private owner history",async t=>{
  let calls=0;
  const {db,tick,request,load,check}=await setup(t,url=>{
    calls++;
    assert.equal(url,"https://raw.githubusercontent.com/"+repo+"/refs/heads/merge-feed/merges.json");
    return feedFor([pull(22),pull(21),pull(20),pull(19),pull(18),pull(17,target.after)]);
  });
  const before=JSON.parse((await load()).document);
  await tick("* * * * *");
  assert.equal(calls,0);
  await tick(cadence);
  assert.equal(calls,1);
  const after=await load(),saved=JSON.parse(after.document);
  assert.deepEqual(saved.tasks.slice(0,29),before.tasks);
  assert.deepEqual(saved.library.items.slice(0,-5),before.library.items);
  assert.equal(saved.tasks.length,34);
  assert.equal(saved.tasks.at(-1).completedOn,"2026-12-21");
  assert.equal(saved.library.items.at(-1).url,pull(22).html_url);
  assert.equal((await request()).status,200);
  await tick(cadence);
  assert.deepEqual(await load(),after);
  assert.equal((await db.prepare("SELECT count(*) n FROM edits").first()).n,1);
  const log=await (await request("/activity")).json();
  assert.deepEqual(log.rows.map(r=>r.details.number),[22,21,20,19,18]);
  assert.ok(log.checked);
  assert.equal((await request("/activity","")).status,401);
  assert.equal((await request("/activity","other@example.org")).status,403);
  assert.equal((await request("/activity",owner,{})).status,404);
  assert.equal((await request("/activity/3")).status,200);
  for(const sql of ["DELETE FROM plan_activity","UPDATE plan_activity SET details='{}'"])
    await assert.rejects(db.prepare(sql).run(),/append-only/);
  await check([pull(24,"2027-04-02T10:00:00Z")]);
  assert.equal(JSON.parse((await load()).document).endDate,"2027-04-02");
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await request("/activity")).status,403);
  await assert.rejects(check([pull(25)]),/owner/);
});

test("editor audit is atomic and never includes notes, file contents or unrelated plans",async t=>{
  const {db,request,send,input}=await setup(t);
  input.tasks[0].status="In progress";
  input.tasks[0].notes="More private marker";
  const body={revision:"first",plan:input};
  assert.equal((await request("",owner,body)).status,200);
  assert.equal((await request("",owner,body)).status,409);
  const log=await (await request("/activity")).json();
  assert.equal(log.rows.length,1);
  assert.match(log.rows[0].details.changes[0],/Done → In progress/);
  assert.doesNotMatch(JSON.stringify(log),/marker|@example|filename/i);
  assert.equal((await send("/projects/launch-verification/activity",owner,undefined,origin,"pilot")).status,403);
  assert.equal((await db.prepare("SELECT count(*) n FROM edits").first()).n,1);
});

test("changed owner, collision, bad origin, network outage and failed event append leave the plan intact",async t=>{
  const {db,check,load}=await setup(t);
  const io=database(db);
  const before=await load();
  await assert.rejects(check([pull(2)]),/reconciliation/);
  await assert.rejects(check([{...pull(19),merge_commit_sha:"invalid"}]),/Unexpected/);
  await assert.rejects(sync(io,target,owner,async()=>new Response("",{status:429})),/429/);
  for(const invalid of [{repoId:0},{repo:"someone/else"},{branch:"other"},{version:2},{merges:[]}]){
    await assert.rejects(sync(io,target,owner,async()=>Response.json({...feedFor([pull(19)]),...invalid})),/Unexpected/);
  }
  await assert.rejects(check([pull(20),pull(20)]),/Duplicate/);
  await assert.rejects(check([pull(18)],{...io,batch:async statements=>{
    await db.prepare("UPDATE members SET enabled=0").run();
    return io.batch(statements);
  }}),/Changed plan/);
  await db.prepare("UPDATE members SET enabled=1").run();
  await db.prepare("CREATE TRIGGER reject_event BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'fail log'); END").run();
  await assert.rejects(check([pull(18)]),/fail log/);
  assert.deepEqual(await load(),before);
  for(const table of ["plan_activity","plan_sync","edits"])
    assert.equal((await db.prepare("SELECT count(*) n FROM "+table).first()).n,0);
});

test("repeat setup preserves original receipts and never replaces unrelated timers",async t=>{
  const {enableSchedule}=await import("../activity-operator.mjs");
  const {db}=await setup(t);
  const io=database(db);
  await db.prepare("UPDATE projects SET revision='second',edited_at='2026-12-22',edited_by='test'").run();
  const run=(sql,params=[])=>io.rows(sql,params);
  await prepareLog(run,owner);
  await prepareLog(run,owner);
  assert.deepEqual(await run("SELECT event_key FROM plan_activity"),[{event_key:"edit:second"}]);
  let schedules=[{cron:"* * * * *"}],writes=0;
  async function api(path,input){
    assert.equal(path,"/workers/scripts/rudi-projects/schedules");
    if(input){writes++;schedules=input.body}
    return {schedules};
  }
  await assert.rejects(enableSchedule(api),/Unexpected Worker schedule/);
  assert.equal(writes,0);
  schedules=[];
  await enableSchedule(api);
  await enableSchedule(api);
  assert.equal(writes,1);
  assert.deepEqual(schedules,[{cron:cadence}]);
});

test("simultaneous checks, late merges, paging and a removed task cannot duplicate history",async t=>{
  const {db,request,load,check}=await setup(t);
  const future="2090-03-02T12:00:00Z";
  const pending=Array.from({length:27},(_,i)=>pull(30+i,future));
  const [first,second]=await Promise.allSettled([check(pending),check(pending)]);
  assert.ok(first.status==="fulfilled"||second.status==="fulfilled");
  const page=await (await request("/activity")).json();
  assert.equal(page.rows.length,25);
  assert.ok(page.more);
  const last=await (await request("/activity/"+page.rows.at(-1).id)).json();
  assert.equal(last.rows.length,2);
  assert.equal(last.more,false);
  const saved=await load();
  const input=JSON.parse((await (await request()).text()).split('id="baseline">')[1].split("</script>")[0]).plan;
  assert.ok(input.library.taskLinks.some(link=>link.taskId==="pr-30"));
  const tasks=input.tasks.filter(task=>task.id!=="pr-30");
  const plan={...input,tasks,library:retainTaskLinks(input.library,tasks)};
  assert.ok(plan.library.items.some(doc=>doc.id==="merge-30"));
  assert.equal((await request("",owner,{revision:saved.revision,plan})).status,200);
  const replay=await check([...pending,pull(23,future)]);
  assert.deepEqual(replay.merges.map(pr=>pr.number),[23]);
  assert.equal(JSON.parse((await load()).document).tasks.some(task=>task.id==="pr-30"),false);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM plan_activity").first()).n,29);
});

test("a late feed update recovers earlier merges despite a newer check, with canonical links",async t=>{
  const {db,check,load}=await setup(t);
  await check([pull(22)]);
  await db.prepare("UPDATE plan_sync SET checked_at='2030-01-01T00:00:00Z'").run();
  const late={...pull(21),html_url:"https://untrusted.invalid/"};
  assert.deepEqual((await check([late,pull(22)])).merges.map(p=>p.number),[21]);
  const updated=JSON.parse((await load()).document);
  assert.equal(updated.library.items.at(-1).url,pull(21).html_url);
  assert.equal((await check([late,pull(22)])).merges.length,0);
});
