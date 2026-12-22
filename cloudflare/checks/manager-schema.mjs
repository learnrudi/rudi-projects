import test from "node:test";
import assert from "node:assert/strict";
import {prepareManager} from "../workspace-deploy.mjs";
import {fixture,owner} from "../workspace-fixture.mjs";
import {examplePlans} from "../../scripts/examples.mjs";

async function migrate(db){
  const settings=await prepareManager(async sql=>(await db.prepare(sql).all()).results);
  assert.deepEqual(settings,{TASK_MANAGER:"1"});
}

test("deployment stops before enabling reports if plan identities are incomplete",async()=>{
  for(const row of [{missing:1,ready:1},{missing:0,ready:0}]){
    await assert.rejects(prepareManager(async()=>[row]),/identities/);
  }
});

test("D1 migration preserves existing plans, receipts and old writers across retries",async t=>{
  const {db,send,dispose}=await fixture();
  t.after(dispose);
  const save=async plan=>{
    const reply=await send("/workspace/api",owner,{action:"save",plan});
    assert.equal(reply.status,200);
    return (await reply.json()).slug;
  };
  const [project,campaign,role]=examplePlans();
  const first=await save(project);
  await save(campaign);
  await db.prepare("UPDATE projects SET revision='changed' WHERE slug=?").bind(first).run();
  await db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT project,'edit:changed',revision,saved_at,'{"kind":"legacy"}' FROM edits`).run();
  async function state(){
    const rows=[];
    for(const table of ["projects","members","edits","plan_activity","workspace_activity"])
      rows.push((await db.prepare("SELECT * FROM "+table+" ORDER BY rowid").all()).results);
    return rows;
  }
  const before=await state();
  const ids=async()=>(await db.prepare("SELECT * FROM plan_ids ORDER BY plan_id").all()).results;
  await migrate(db);
  assert.equal((await db.prepare("SELECT count(*) n FROM plan_sources").first()).n,0);
  const original=await ids();
  assert.equal(original.length,2);
  assert.equal((await send("/workspace/task-manager/"+original[0].plan_id)).status,404);
  assert.equal((await send("/workspace/task-manager/"+original[0].plan_id,owner,{action:"save"})).status,404);
  await migrate(db);
  assert.deepEqual(await ids(),original);
  assert.deepEqual(await state(),before);
  assert.equal(await save(project),first);
  const third=await save(role);
  const all=await ids();
  assert.deepEqual(all.slice(0,2),original);
  assert.equal(all.length,3);
  assert.equal(all[2].project,third);
  assert.equal(new Set(all.map(i=>i.plan_uuid)).size,3);
  for(const row of all){
    assert.ok(Number.isSafeInteger(row.plan_id)&&row.plan_id>0);
    assert.match(row.plan_uuid,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
  await db.prepare("INSERT INTO plan_sources(plan_id,source) VALUES(?,?)").bind(all[0].plan_id,"chat:alpha").run();
  for(const sql of [
    "UPDATE plan_ids SET plan_id=9","DELETE FROM plan_ids",
    "INSERT INTO plan_sources VALUES(999,'missing',0)",
    "INSERT INTO plan_sources VALUES(1,'chat:alpha',0)",
    "INSERT INTO plan_sources VALUES(1,'https://bad',0)",
    "INSERT INTO plan_sources VALUES(1,'chat:other',2)"
  ])await assert.rejects(db.prepare(sql).run());
  await migrate(db);
  assert.deepEqual(await ids(),all);
  assert.equal((await db.prepare("SELECT allow_status FROM plan_sources").first()).allow_status,0);
});
