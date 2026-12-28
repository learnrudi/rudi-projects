// Exercise both hosted adapters against one synthetic database. Neither adapter
// should grant access to the other or confuse the other's activity receipts.
import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner} from "../workspace-fixture.mjs";
import {ownerStore} from "../remote-mcp/owner-store.mjs";

test("owner MCP edits and Codex checkpoints preserve independent grants and revisions",async t=>{
  const {db,send,dispose}=await fixture(undefined,{manager:true});
  t.after(dispose);
  const store=ownerStore({DB:db},{email:owner,sub:"test-owner"});
  const created=await store.write("initiatives_create",{
    requestId:"integration-create",type:"project",name:"Release rehearsal",month:"2027-01"
  });
  assert.ok(created.id,created.error);
  const {plans}=await (await send("/workspace/api",owner,{action:"list"})).json();
  const plan=plans.find(p=>p.planUuid===created.id);
  assert.ok(plan);
  const source="codex:rehearsal",eventId="a".repeat(64);
  const checkpoint={planId:plan.planId,planUuid:created.id,type:"project",source,
    taskId:"local-task",eventId,kind:"progress",reportedAt:1700000000,summary:"Reviewing the release"};
  const post=body=>send("/workspace/codex-progress",owner,body);
  assert.equal((await post(checkpoint)).status,403);
  await db.prepare("INSERT INTO plan_sources(plan_id,source) VALUES(?,?)").bind(plan.planId,source).run();
  assert.equal((await post(checkpoint)).status,200);

  // The same request ID in two different channels must not mask an edit.
  const update={id:created.id,revision:created.revision,requestId:eventId,objective:"Check the dashboard"};
  const result=await store.write("initiatives_update",update);
  assert.ok(result.revision,result.error);
  assert.notEqual(result.revision,created.revision);
  assert.equal((await store.write("initiatives_update",update)).duplicate,true);
  assert.equal((await (await post(checkpoint)).json()).duplicate,true);
  const blocked={...checkpoint,eventId:"b".repeat(64),kind:"saved",revision:result.revision,status:"Done"};
  assert.equal((await post(blocked)).status,403);
  const feed=await (await send("/workspace/codex-progress")).json();
  assert.deepEqual(feed.events.map(e=>e.summary),[checkpoint.summary]);
  const current=await store.read("projects_read",{id:created.id});
  assert.equal(current.revision,result.revision);
  assert.ok(!JSON.stringify(current).includes(checkpoint.summary));

  await db.prepare("UPDATE members SET enabled=0 WHERE email=?").bind(owner).run();
  assert.equal((await post(checkpoint)).status,403);
  assert.ok((await store.read("projects_read",{id:created.id})).error);
  assert.ok((await store.write("initiatives_update",update)).error);
});
