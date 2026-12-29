import test from "node:test";
import assert from "node:assert/strict";
import {separateTeam,fixture,owner,origin} from "../workspace-fixture.mjs";
import {managePlan} from "../manager.mjs";
import {examplePlans} from "../../scripts/examples.mjs";

const api="/workspace/api";
const base="/workspace/task-manager/";
const source="chat:review";
async function setup(t){
  const {send,dispose,db}=await fixture(undefined,{manager:true});
  t.after(dispose);
  for(const plan of examplePlans()){
    const result=await send(api,owner,{action:"save",plan,teamChoices:separateTeam(plan)});
    assert.equal(result.status,200);
  }
  const {plans}=await (await send(api,owner,{action:"list"})).json();
  assert.equal(plans.length,3);
  const read=slug=>db.prepare("SELECT revision,document FROM projects WHERE slug=?").bind(slug).first();
  const grant=(id,key=source,status=0)=>db.prepare("INSERT INTO plan_sources VALUES(?,?,?)").bind(id,key,status).run();
  return {db,send,plans,read,grant};
}

test("one owner update contract for projects, campaigns and roles, including retries and private files",async t=>{
  const {send,plans,read,grant}=await setup(t);
  const targets={project:"revoke",campaign:"review",role:"triage-0-on-2027-01-18"};
  for(const {type,planId,planUuid,slug} of plans){
    const path=base+planId,page="/workspace/plans/"+slug;
    const before=await read(slug);
    const plan=JSON.parse(before.document);
    const taskId=targets[type];
    await grant(planId);
    await grant(planId,"git:work",1);
    const report=await (await send(path)).json();
    assert.equal(report.type,type);
    assert.equal(report.planId,planId);
    assert.equal(report.planUuid,planUuid);
    assert.equal(report.revision,before.revision);
    assert.equal(report.total,plan.tasks.length);
    assert.equal(report.sources.length,2);
    assert.doesNotMatch(JSON.stringify(report),/"(library|comments|prospects|sequences|notes|email|context|permissions)":/);
    const input={revision:report.revision,taskId,source,eventId:"work-1",summary:"Checked an example"};
    const post=body=>send(path,owner,body);
    assert.equal((await post({...input,status:"Done"})).status,403);
    const first=await post(input);
    assert.equal(first.status,200);
    const result=await first.json();
    assert.equal(result.duplicate,false);
    assert.notEqual(result.revision,report.revision);
    const after=await read(slug);
    const saved=JSON.parse(after.document);
    const task=saved.tasks.find(t=>t.id===taskId);
    assert.equal(task.comments.at(-1).text,"chat:review · Checked an example");
    delete task.comments;
    assert.deepEqual(saved,plan);
    assert.equal((await (await post(input)).json()).duplicate,true);
    assert.equal((await (await post({...input,source:"git:work"})).json()).duplicate,true);
    assert.equal((await post({...input,summary:"Changed"})).status,409);
    assert.equal((await post({...input,eventId:"stale"})).status,409);
    assert.deepEqual(await read(slug),after);
    const progress={...input,source:"git:work",revision:after.revision,eventId:"work-2",status:"Done"};
    assert.equal((await post(progress)).status,200);
    const final=JSON.parse((await read(slug)).document);
    const done=final.tasks.find(t=>t.id===taskId);
    assert.equal(done.status,"Done");
    if(type==="role")assert.equal(done.lastOpen,"Planned");
    assert.deepEqual(final.tasks.filter(t=>t.id!==taskId),plan.tasks.filter(t=>t.id!==taskId));
    assert.deepEqual(final.library,plan.library);
    assert.deepEqual(final.prospects,plan.prospects);
    assert.deepEqual(final.deliverables,plan.deliverables);
    assert.match(await (await send(page)).text(),/data-activity="enabled"/);
    const history=await (await send(page+"/activity")).json();
    assert.equal(history.github,false);
    assert.equal(history.rows.length,3);
    assert.equal(history.rows[2].details.kind,"create");
    assert.equal(history.rows[0].details.taskId,taskId);
    assert.match(history.rows[0].details.changes[0],/→ Done/);
    assert.doesNotMatch(JSON.stringify(history),/Checked an example|@example|filename/);
  }
});

test("reject unapproved sources, cross-plan access, stale grants and unsafe changes",async t=>{
  const {send,db,read,plans,grant}=await setup(t);
  const {planId,slug}=plans.find(p=>p.type==="project");
  const path=base+planId;
  const before=await read(slug);
  const event={revision:before.revision,taskId:"revoke",eventId:"task-1",source,summary:"Ready"};
  const post=body=>send(path,owner,body);
  await grant(plans.find(p=>p.type==="role").planId);
  assert.equal((await post(event)).status,403);
  await grant(planId,source,1);
  assert.equal((await send(path,"")).status,401);
  assert.equal((await send(path,owner,event,"https://example.org")).status,403);
  assert.equal((await send(path,owner,event,origin,"pilot")).status,401);
  assert.equal((await send("/projects/task-manager/"+planId,owner,event,origin,"pilot")).status,403);
  assert.equal((await send(base+"0001")).status,404);
  assert.equal((await send(base+"9007199254740993")).status,400);
  assert.equal((await send(base+"9999")).status,403);
  for(const extra of [{summary:"  "},{summary:"x".repeat(501)},{summary:"bad\nline"},{actor:"other"},
    {source:"https://arbitrary"},{eventId:""},{status:"Accepted"},{planId},{notes:"secret"}]){
    assert.equal((await post({...event,...extra})).status,400);
  }
  for(const taskId of ["missing","decision","review","walk","spec"]){
    assert.equal((await post({...event,taskId,status:"Done"})).status,409);
  }
  await db.prepare("UPDATE members SET role='contributor' WHERE project=?").bind(slug).run();
  assert.equal((await post(event)).status,403);
  assert.equal((await send(path)).status,403);
  assert.equal((await send("/workspace/plans/"+slug+"/activity")).status,403);
  await db.prepare("UPDATE members SET role='owner',enabled=0 WHERE project=?").bind(slug).run();
  assert.equal((await post(event)).status,403);
  assert.deepEqual(await read(slug),before);
});

test("a revoked source or owner between read and commit leaves no comment or event",async t=>{
  const {db,read,plans,grant}=await setup(t);
  const {planId,slug}=plans.find(p=>p.type==="project");
  await grant(planId);
  const before=await read(slug);
  const event={revision:before.revision,taskId:"revoke",eventId:"review",source,summary:"Checked"};
  const actor={email:owner,sub:"test-subject"};
  for(const sql of ["DELETE FROM plan_sources WHERE plan_id=?",
    "UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_id=?)"]){
    const DB={
      prepare:query=>db.prepare(query),
      async batch(statements){
        await db.prepare(sql).bind(planId).run();
        return db.batch(statements);
      }
    };
    const result=await managePlan({DB,CLIENT:"rudi-online",WORKSPACE_OWNER:owner},actor,planId,event);
    assert.equal(result.status,409);
    assert.deepEqual(await read(slug),before);
    const count=await db.prepare("SELECT count(*) AS n FROM plan_activity WHERE project=?").bind(slug).first();
    assert.equal(count.n,1); // Only the creation event remains.
    if(sql.startsWith("DELETE"))await grant(planId);
  }
});

test("a failed log append rolls back the update and concurrent attempts leave one receipt",async t=>{
  const {db,plans,read,grant,send}=await setup(t);
  const {planId,slug}=plans.find(p=>p.type==="campaign");
  await grant(planId);
  const before=await read(slug);
  const post=()=>send(base+planId,owner,{revision:before.revision,taskId:"reply",source,eventId:"test",summary:"Draft prepared"});
  await db.prepare("CREATE TRIGGER fail_log BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test abort'); END").run();
  assert.equal((await post()).status,503);
  assert.deepEqual(await read(slug),before);
  await db.prepare("DROP TRIGGER fail_log").run();
  const attempts=await Promise.all([post(),post()]);
  assert.ok(attempts.some(r=>r.ok)&&attempts.every(r=>r.ok||r.status===409));
  for(const table of ["plan_activity","edits"]){
    assert.equal((await db.prepare("SELECT count(*) n FROM "+table+" WHERE project=?").bind(slug).first()).n,table==="edits"?1:2);
  }
  assert.equal(JSON.parse((await read(slug)).document).tasks.find(t=>t.id==="reply").comments.length,1);
});
