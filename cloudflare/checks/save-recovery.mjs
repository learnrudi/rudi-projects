import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,validatePlan} from "../../src/plan.mjs";
import {maxRow} from "../storage.mjs";
import {fixture,owner} from "../workspace-fixture.mjs";

function campaign(){
  const plan=createPlan("Capacity","2027-01","campaign");
  plan.team=[];
  plan.prospects=Array.from({length:360},(_,i)=>({id:"p"+i,name:"Person "+i,company:"Example",notes:""}));
  let left=maxRow-Buffer.byteLength(JSON.stringify(validatePlan(plan)));
  for(const p of plan.prospects){
    p.notes="x".repeat(Math.min(left,5000));
    left-=p.notes.length;
  }
  assert.equal(left,0);
  return validatePlan(plan);
}

test("metadata limits use UTF-8 bytes and a corrected retry commits exactly once",async t=>{
  const {db,send,dispose}=await fixture();
  t.after(dispose);
  const {slug}=await (await send("/workspace/api",owner,{action:"save",plan:createPlan("Small","2027-01","campaign")})).json();
  const path="/workspace/plans/"+slug;
  const read=()=>db.prepare("SELECT revision, length(CAST(document AS BLOB)) AS bytes FROM projects WHERE slug=?").bind(slug).first();
  const count=()=>db.prepare("SELECT count(*) AS n FROM edits WHERE project=?").bind(slug).first("n");
  const post=(revision,plan)=>send(path,owner,{revision,plan});
  const full=campaign();
  const below=structuredClone(full);
  below.prospects[0].notes=below.prospects[0].notes.slice(1);
  const over=structuredClone(below);
  over.prospects[0].notes+="é";
  const first=await post((await read()).revision,below);
  assert.equal(first.status,200);
  assert.equal(first.headers.get("X-Workspace-Size"),"near-limit");
  const prior=await read(),before=await count();
  assert.equal(prior.bytes,maxRow-1);
  const rejected=await post(prior.revision,over);
  assert.equal(rejected.status,413);
  assert.deepEqual(await rejected.json(),{reason:"metadata"});
  assert.match(rejected.headers.get("X-Workspace-Reference"),/^[0-9a-f]{32}$/);
  assert.deepEqual(await read(),prior);
  assert.equal(await count(),before);
  const accepted=await post(prior.revision,full);
  assert.equal(accepted.status,200);
  const after=await read();
  assert.equal(after.bytes,maxRow);
  assert.notEqual(after.revision,prior.revision);
  assert.equal((await post(prior.revision,full)).status,409);
  assert.equal(await count(),before+1);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(slug).run();
  assert.equal((await post(after.revision,below)).status,403);
  assert.deepEqual(await read(),after);
  assert.equal(await count(),before+1);
});
