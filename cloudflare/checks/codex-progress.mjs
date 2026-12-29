import test from "node:test";
import assert from "node:assert/strict";
import {separateTeam,fixture,owner} from "../workspace-fixture.mjs";
import {examplePlans} from "../../scripts/examples.mjs";

const path="/workspace/codex-progress",source="codex:example";
const targets={project:"revoke",campaign:"review",role:"triage-0-on-2027-01-18"};
async function setup(t){
  const {send,dispose,db}=await fixture(undefined,{manager:true});
  t.after(dispose);
  for(const plan of examplePlans())assert.equal((await send("/workspace/api",owner,{action:"save",plan,teamChoices:separateTeam(plan)})).status,200);
  const {plans}=await (await send("/workspace/api",owner,{action:"list"})).json();
  const payload=({type,planId,planUuid})=>({planId,planUuid,type,source,taskId:targets[type],
    eventId:String(planId).padStart(64,"0"),kind:"progress",reportedAt:1700000000,summary:"Preparing an example"});
  const grant=()=>db.prepare("INSERT INTO plan_sources SELECT plan_id,?,1 FROM plan_ids").bind(source).run();
  return {plans,db,send,grant,payload,post:body=>send(path,owner,body)};
}

test("three initiative types deliver private checkpoints exactly once, without editing the plan",async t=>{
  const {send,plans,post,payload,grant,db}=await setup(t);
  assert.equal(plans.length,3);
  await grant();
  for(const plan of plans){
    const item=payload(plan);
    const report=async()=>await (await send("/workspace/task-manager/"+plan.planId)).json();
    const before=await report();
    assert.deepEqual(await (await post(item)).json(),{eventId:item.eventId,duplicate:false});
    assert.equal((await (await post(item)).json()).duplicate,true);
    assert.equal((await post({...item,summary:"Changed"})).status,409);
    const after=await report();
    assert.deepEqual({...after,checkedAt:before.checkedAt},before);
    const change={...item,eventId:"a"+item.eventId.slice(1),revision:before.revision,kind:"saved",status:"Done"};
    assert.equal((await post(change)).status,200);
    assert.equal((await (await post(change)).json()).duplicate,true);
    assert.equal((await report()).tasks.find(task=>task.id===item.taskId).status,"Done");
  }
  const feed=await (await send(path)).json();
  assert.equal(feed.events.length,6);
  assert.equal(feed.events[0].status,"Done");
  assert.doesNotMatch(JSON.stringify(feed),/planUuid|fingerprint|email|notes|manager:|source|actor/);
  await db.prepare("DELETE FROM plan_sources").run();
  assert.deepEqual(await (await send(path)).json(),{events:[]});
  assert.equal((await post(payload(plans[0]))).status,403);
});

test("require approved owner, source, UUID, safe text and current permissions",async t=>{
  const {db,send,grant,post,plans,payload}=await setup(t);
  const item=payload(plans[0]);
  assert.equal((await post(item)).status,403);
  await grant();
  assert.equal((await send(path,"someone@example.org")).status,403);
  assert.equal((await send(path,"someone@example.org",item)).status,403);
  assert.equal((await send(path,owner,item,"https://example.org")).status,403);
  for(const patch of [{planUuid:plans[1].planUuid},{type:plans[1].type},{source:"codex:other"}]){
    assert.equal((await post({...item,...patch})).status,403);
  }
  for(const patch of [{raw:"transcript"},{summary:"/private/file"},{summary:"x@example.org"},
    {status:"Done"},{kind:"approved"},{summary:"x".repeat(241)},{reportedAt:"now"},
    {summary:"api_key"},{summary:"12345678"},{summary:"x".repeat(42)},{summary:"x\u200by"}]){
    assert.equal((await post({...item,...patch})).status,400);
  }
  const change={...item,kind:"saved",status:"Done",revision:"stale"};
  assert.equal((await post(change)).status,409);
  await db.prepare("UPDATE plan_sources SET allow_status=0").run();
  assert.equal((await post(change)).status,403);
  assert.equal((await post({...item,taskId:"local-task"})).status,200);
  await db.prepare("UPDATE members SET enabled=0 WHERE email=?").bind(owner).run();
  assert.equal((await post(item)).status,403);
  assert.equal((await (await send(path)).json()).events.length,0);
});
