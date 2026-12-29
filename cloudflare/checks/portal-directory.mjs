import test from "node:test";
import assert from "node:assert/strict";
import {portalFixture,owner} from "../portal-fixture.mjs";
import {directoryFixture} from "../portal-directory-fixture.mjs";
import {directoryPlan} from "../portal-directory-release.mjs";

const profile="/projects/workspace/profile",dashboard="/projects/workspace/home";
async function sample(t){
  const f=await portalFixture({mail:false});
  t.after(f.dispose);
  const {db,slug,send,viewers,origin}=f;
  await db.prepare(`INSERT INTO projects(slug,client,revision,document,active)
    SELECT 'second',client,'v2',json_set(document,'$.name','Extra','$.team',json_array(
    json_object('name','Other alias','type','human','role','Lead','teamGroup','Private'),
    json_object('name','Teammate 2','type','human','role','Sponsor'),
    json_object('name','Teammate 3','type','human','role','Mentor'))),1 FROM projects WHERE slug=?`).bind(slug).run();
  await db.prepare("INSERT INTO members VALUES('second',?,'owner',1)").bind(owner).run();
  const json=async(path,email=owner,aud="owner")=>{
    const r=await send(path,email,undefined,aud,origin,"application/json");
    assert.equal(r.status,200);
    return r.json();
  };
  const api="/projects/workspace/access/second";
  const {snapshot:{review,meetings},viewers:choices}=await json(api);
  const v=choices.find(row=>row.email===viewers[0]);
  const grant={action:"grant",id:v.id,email:viewers[0],revision:v.revision,projectRevision:"v2",
    version:null,member:"Other alias",selection:"1".repeat(review.workspace.team.length+review.rows.length+meetings.length)};
  assert.equal((await send(api,owner,grant)).status,200);
  const matches=[[[slug,"Teammate 2"],["second","Teammate 2"]]];
  return {...f,json,...directoryFixture(f,matches)};
}
async function inventory(db){
  const tables=["members","project_tab_access","viewer_access","portal_approvals","project_signin_links","portal_initiative_access"];
  return Promise.all(tables.map(async table=>(await db.prepare("SELECT * FROM "+table+" ORDER BY rowid").all()).results));
}

test("reviewed migration persists one identity per linked or confirmed pair, never by a name alone",async t=>{
  const {db,json,send,viewers,release,slug}=await sample(t);
  const before=await inventory(db);
  const docs=()=>db.prepare("SELECT * FROM projects ORDER BY slug").all().then(r=>r.results);
  const original=await docs();
  const plan=await release();
  assert.equal(plan.directory.status,"planned");
  assert.equal(plan.directory.people,11);
  assert.equal(plan.directory.assignments,13);
  await assert.rejects(release("wrong"),/exact portfolio/);
  assert.equal(await db.prepare("SELECT 1 FROM sqlite_master WHERE name='portal_people'").first(),null);
  assert.equal((await release(plan.proof)).directory.status,"current");
  assert.equal((await release()).status,"current");
  await assert.rejects(release(plan.proof),/exact portfolio/);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM portal_people").first("n"),11);
  assert.equal(await db.prepare("SELECT seed FROM portal_directory").first("seed"),null);
  assert.deepEqual(await docs(),original);
  const plans=(await json(dashboard)).plans;
  const [a,b]=[slug,"second"].map(s=>plans.find(p=>p.slug===s).team);
  assert.ok(a[0].personId);
  assert.equal(a[0].personId,b[0].personId);
  assert.equal(a[1].personId,b[1].personId);
  assert.notEqual(a[2].personId,b[2].personId);
  assert.equal(b[1].access,"unlinked");
  assert.equal(b[0].teamGroup,"Private");
  const view=await json("/workspace/home",viewers[0],"view");
  assert.equal(view.plans[0].team[0].teamProfile,view.plans[1].team[0].teamProfile);
  assert.ok(view.plans[0].team[0].teamProfile);
  assert.doesNotMatch(JSON.stringify(view),/personId|personVersion|directoryName|Private|@example/);
  assert.equal((await json("/workspace/home",viewers[1],"view")).plans.length,1);
  assert.equal((await send("/workspace/initiatives/second/",viewers[1],undefined,"view")).status,403);
  assert.deepEqual(await inventory(db),before);
});

test("a profile edit and reuse update one directory, preserving permissions, private files and assignment identity",async t=>{
  const {db,json,send,viewers,migrate,slug}=await sample(t);
  await migrate();
  const before=await inventory(db);
  const roster=async()=>(await json(dashboard)).plans;
  const person=(await roster()).find(p=>p.slug===slug).team[3];
  const rename={action:"renamePerson",id:person.personId,version:person.personVersion,name:"Updated name"};
  assert.equal((await send(profile,viewers[0],rename,"view")).status,401);
  assert.equal((await send(profile,viewers[0],rename)).status,403);
  assert.equal((await send(profile,owner,rename,"owner","https://other.example.org")).status,403);
  assert.equal((await send(profile,owner,{...rename,email:owner})).status,400);
  assert.equal((await send(profile,owner,rename)).status,200);
  assert.equal((await send(profile,owner,rename)).status,409);
  const add={action:"placePerson",id:rename.id,version:2,slug:"second",planRevision:"v2",group:"Advisors",role:"Coach"};
  for(const extra of [{slug:"foreign"},{planRevision:"old"},{version:1},{id:"not-found"}])
    assert.equal((await send(profile,owner,{...add,...extra})).status,409);
  assert.equal((await send(profile,owner,{...add,sendInvite:true})).status,400);
  await assert.rejects(db.prepare(`UPDATE projects SET document=json_insert(document,'$.team[#]',
    json_object('name','Teammate 4','type','human','role','Lead')) WHERE slug='second'`).run(),/Review portal team/);
  await db.prepare("CREATE TRIGGER stop_edit BEFORE UPDATE OF document ON projects BEGIN SELECT RAISE(ABORT,'blocked'); END").run();
  assert.equal((await send(profile,owner,add)).status,503);
  assert.equal(await db.prepare("SELECT 1 FROM portal_assignments WHERE project='second' AND person_id=?").bind(rename.id).first(),null);
  await db.prepare("DROP TRIGGER stop_edit").run();
  assert.equal((await send(profile,owner,add)).status,200);
  assert.equal((await send(profile,owner,add)).status,409);
  const assigned=async()=>(await roster()).flatMap(p=>p.team.filter(m=>m.personId===rename.id));
  const rows=await assigned();
  assert.equal(rows.length,2);
  assert.ok(rows.every(m=>m.directoryName===rename.name));
  assert.ok(rows.some(m=>m.role==="Coach"&&m.teamGroup==="Advisors"&&m.access==="unlinked"));
  assert.equal(await db.prepare("SELECT count(*) AS n FROM portal_people").first("n"),11);
  await db.prepare(`UPDATE projects SET document=json_set(document,'$.team[3].role','Coordinator',
    '$.team[3].teamGroup','Planning') WHERE slug='second'`).run();
  assert.ok((await assigned()).some(m=>m.role==="Coordinator"&&m.teamGroup==="Planning"));
  assert.doesNotMatch(JSON.stringify(await json("/workspace/home",viewers[0],"view")),/Updated name|Planning/);
  assert.deepEqual(await inventory(db),before);
});

test("migration stops on conflicting identities and stale rosters, and can recover before enrollment",async t=>{
  const f=await sample(t);
  const {db,entry,release,migrate}=f;
  const plan=await directoryPlan(entry,{matches:[]});
  await db.prepare("INSERT INTO project_signin_links VALUES('second',?,'Teammate 2','second')").bind(owner).run();
  await assert.rejects(release(),/Conflicting profile/);
  await assert.rejects(plan.migrate(),/changed during migration/);
  assert.equal(await db.prepare("SELECT 1 FROM portal_people").first(),null);
  await db.prepare("DELETE FROM project_signin_links WHERE project='second'").run();
  assert.equal((await migrate()).directory.status,"current");
});
