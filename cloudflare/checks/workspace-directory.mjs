import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {fixture,owner} from "../workspace-fixture.mjs";
import {createPlan} from "../../src/plan.mjs";
import {migrateDirectory,rosterDigest} from "../directory-migration.mjs";

async function setup(t,manager){
  const w=await fixture(undefined,{manager});
  t.after(w.dispose);
  const post=(action,fields={},user=owner)=>w.send("/workspace/api",user,{action,...fields});
  const run=async(sql,params=[])=>{
    const stmt=w.db.prepare(sql);
    return (await (params.length?stmt.bind(...params):stmt).all()).results;
  };
  for(const [name,person] of [["Start","Robin"],["Next","Robin A."],["Last","Alex"]]){
    const plan=createPlan(name,"2027-01");
    plan.team=[{name:person,type:"human",role:name},{type:"agent",name:"Scout",role:name,supervisor:person,context:"Private"}];
    assert.equal((await post("save",{plan})).status,200);
  }
  return {run,post};
}

test("consolidation requires the reviewed roster, exact disjoint matches and one placement per initiative",async t=>{
  const {run}=await setup(t,false);
  for(const sql of readFileSync(new URL("../manager.sql",import.meta.url),"utf8").trim().split(/;\n\n/))await run(sql);
  const snapshot=()=>run("SELECT slug,document,revision,edited_by FROM projects ORDER BY slug");
  const before=await snapshot();
  const rows=await run(`SELECT i.plan_uuid AS id,t.value->>'$.name' AS member,t.value->>'$.type' AS kind
    FROM projects p JOIN plan_ids i ON i.project=p.slug JOIN json_each(p.document,'$.team') t ORDER BY i.plan_uuid,member`);
  const group={type:"human",name:"Robin",aliases:["Robin","Robin A."],count:2,personal:true};
  const review={digest:rosterDigest(rows),matches:[group]};
  const apply=(options={},execute=true)=>migrateDirectory(run,owner,{...review,...options},execute);
  await assert.rejects(apply({digest:"stale"}),/current roster/);
  await assert.rejects(apply({matches:[group,group]}),/Ambiguous/);
  await assert.rejects(apply({matches:[{...group,count:3}]}),/Unverified/);
  assert.equal((await apply({},false)).schema,false);
  const expected={schema:true,verified:true,profiles:5,placements:6,personal:2};
  assert.deepEqual(await apply(),expected);
  const links=()=>run("SELECT * FROM workforce_import ORDER BY project,member");
  const first=await links();
  assert.deepEqual(await apply(),expected);
  assert.deepEqual(await links(),first);
  assert.equal(new Set(first.filter(m=>m.kind==="agent").map(m=>m.id)).size,3);
  assert.equal((await run("SELECT * FROM project_signin_links")).length,2);
  assert.equal((await run("SELECT * FROM members")).length,3);
  assert.deepEqual(await snapshot(),before);
  await run("CREATE TABLE workforce_unexpected (id INTEGER)");
  await assert.rejects(apply(),/Unexpected directory schema/);
});

test("web owner reuses a supervised agent and rejects malformed, unauthorized, duplicate and stale saves",async t=>{
  const {post,run}=await setup(t,true);
  const list=async()=> (await post("list",{dashboard:true})).json();
  const {directory,plans}=await list();
  assert.equal(directory,true);
  const profile=plans[0].team[0],dest=plans[1];
  const member={name:profile.name,type:"human",role:"Reviewer"};
  const data={member,id:dest.planUuid,revision:dest.planRevision,profileId:profile.profileId,requestId:crypto.randomUUID()};
  const submit=(edit={},user)=>post("directoryAssign",{...data,...edit},user);
  assert.equal((await submit({},"staff@example.org")).status,403);
  assert.equal((await submit({email:owner})).status,400);
  assert.equal((await submit({revision:"stale"})).status,409);
  assert.equal((await submit({member:{...member,context:"Private"}})).status,400);
  assert.equal((await submit()).status,200);
  assert.equal((await (await submit()).json()).duplicate,true);
  const fresh=(await list()).plans.find(p=>p.planUuid===data.id);
  assert.equal(fresh.team.at(-1).profileId,profile.profileId);
  assert.equal((await submit({requestId:crypto.randomUUID(),revision:fresh.planRevision})).status,409);
  const plan=createPlan("Empty","2027-02");
  plan.team=[{type:"human",name:"Jordan",role:"Owner"}];
  assert.equal((await post("save",{plan})).status,200);
  const target=(await list()).plans.find(p=>p.name==="Empty"),agent=plans[0].team[1];
  const ai={id:target.planUuid,revision:target.planRevision,profileId:agent.profileId,requestId:crypto.randomUUID(),
    member:{type:"agent",name:"Scout",role:"QA"}};
  assert.equal((await submit(ai)).status,409);
  ai.member.supervisor="Jordan";
  assert.equal((await submit(ai)).status,200);
  const saved=(await list()).plans.find(p=>p.name==="Empty").team.at(-1);
  assert.equal(saved.profileId,agent.profileId);
  assert.equal(saved.supervisor,"Jordan");
  assert.equal((await run("SELECT * FROM members")).length,4);
  assert.equal((await run("SELECT * FROM project_signin_links")).length,0);
});
