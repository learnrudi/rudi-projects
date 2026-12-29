import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {examplePlans} from "../../scripts/examples.mjs";
import {fixture,owner,origin,separateTeam} from "../workspace-fixture.mjs";

const guest="reader@client.example";
const staff="staff@example.org";
const all=["overview","tasks","gantt","library","team"];
async function setup(t,email){
  const {db,send,dispose}=await fixture(undefined,{shared:"guests",manager:true});
  t.after(dispose);
  const admin=(action,fields={})=>send("/workspace/api",owner,{action,...fields});
  const external=email===guest;
  const visit=(path,body)=>send(path,email,body,origin,external?"guests":"online");
  const api=(action,fields={})=>visit(external?"/shared/api":"/workspace/api",{action,...fields});
  const plan=examplePlans().find(p=>p.type==="project");
  async function add(name,tabs){
    const {slug}=await (await admin("save",{plan:{...plan,name},teamChoices:separateTeam(plan)})).json();
    assert.ok(slug);
    if(!tabs)return {slug};
    const {code}=await (await admin("invite",{slug,email,role:"viewer",tabs})).json();
    assert.ok(code);
    assert.equal((await api("accept",{code})).status,200);
    // Internal invitations retain the original defaults. Simulate the owner's
    // separate tab selection in the existing permissions table.
    if(!external)await db.prepare(`INSERT OR REPLACE INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at)
      VALUES(?,?,?,1,'owner','now')`).bind(slug,email,JSON.stringify(tabs)).run();
    return {slug,email,code};
  }
  return {db,add,api,visit,admin,plan};
}

test("An external portfolio includes only actively accepted initiatives and granted tabs",async t=>{
  const {add,api,visit,admin,plan}=await setup(t,guest);
  const a=await add("First",all);
  const path="/shared/portfolio";
  assert.equal((await visit(path)).status,403);
  const b=await add("Second",["tasks"]);
  await add("Unrelated");
  assert.equal((await visit(path)).status,200);
  assert.equal((await api("list",{dashboard:true})).status,403);
  const data=await (await api("sharedPortfolio")).json();
  assert.equal(data.plans.length,2);
  assert.equal(data.creator,false);
  const first=data.plans.find(p=>p.slug===a.slug);
  const second=data.plans.find(p=>p.slug===b.slug);
  assert.ok(first.libraryVisible&&first.tasks[0].start);
  assert.equal(first.scheduleTab,"gantt");
  assert.equal(second.scheduleTab,"tasks");
  assert.ok(second.tasks.length);
  assert.ok(second.tasks.every(row=>!("start" in row)&&!("assignee" in row)));
  assert.deepEqual(second.team,[]);
  assert.equal(second.libraryVisible,undefined);
  assert.deepEqual(await (await api("portfolioLibrary")).json(),
    [{slug:a.slug,titles:plan.library.items.map(i=>i.title)}]);
  assert.equal((await admin("revoke",a)).status,200);
  assert.equal((await visit(path)).status,403);
  assert.equal((await api("portfolioLibrary")).status,403);
  assert.equal((await visit("/shared/plans/"+b.slug)).status,200);
});

test("Existing grants migrate once, remain independent, and cannot re-enable a suspended account",async t=>{
  const {db,add,api,admin}=await setup(t,staff);
  const a=await add("First",["library"]);
  const b=await add("Second",["gantt"]);
  const grants=async()=> (await db.prepare("SELECT * FROM members ORDER BY project,email").all()).results;
  const accounts=async()=> (await db.prepare("SELECT * FROM organization_accounts ORDER BY id").all()).results;
  const schema=readFileSync(new URL("../workspace.sql",import.meta.url),"utf8");
  async function migrate(){
    for(const sql of schema.trim().split(/;\n\n/))await db.prepare(sql).run();
  }
  const before=await grants();
  await db.prepare("DELETE FROM organization_accounts").run();
  assert.equal((await api("list")).status,403);
  await migrate();
  const roster=await accounts();
  assert.equal(roster.length,2);
  assert.equal(roster.filter(a=>a.organization==="rudi"&&a.email===staff).length,1);
  await migrate();
  assert.deepEqual(await accounts(),roster);
  assert.deepEqual(await grants(),before);
  assert.deepEqual((await (await api("portfolioLibrary")).json()).map(p=>p.slug),[a.slug]);
  const {plans}=await (await api("list",{dashboard:true})).json();
  assert.deepEqual(plans.find(p=>p.slug===a.slug).tasks,[]);
  assert.equal(plans.find(p=>p.slug===b.slug).scheduleTab,"gantt");
  await db.prepare("UPDATE organization_accounts SET enabled=0 WHERE email=?").bind(staff).run();
  await migrate();
  assert.equal((await api("portfolioLibrary")).status,403);
  assert.deepEqual(await grants(),before);
  await db.prepare("UPDATE organization_accounts SET enabled=1 WHERE email=?").bind(staff).run();
  for(const grant of [a,b])assert.equal((await admin("revoke",grant)).status,200);
  assert.deepEqual((await (await api("list")).json()).plans,[]);
  assert.deepEqual(await accounts(),roster);
});

test("An owner can register a unique organization email before any grant, without sending an invitation",async t=>{
  const {admin,api,db}=await setup(t,staff);
  const address={email:staff.toUpperCase()};
  assert.equal((await api("addSignin",address)).status,403);
  assert.equal((await api("organizationSignins")).status,403);
  assert.equal((await admin("addSignin",{...address,role:"owner"})).status,400);
  assert.equal((await admin("addSignin",address)).status,200);
  assert.equal((await admin("addSignin",{email:staff})).status,409);
  const entries=await (await admin("organizationSignins")).json();
  assert.deepEqual(entries,[{email:staff,enabled:1}]);
  assert.deepEqual((await (await api("list")).json()).plans,[]);
  for(const table of ["members","workspace_invites","project_tab_access"])
    assert.equal((await db.prepare("SELECT count(*) n FROM "+table).first()).n,0);
});
