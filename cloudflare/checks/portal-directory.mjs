import test from "node:test";
import assert from "node:assert/strict";
import {reviewedSnapshot} from "../reviewed-release.mjs";
import {signature} from "../client-access.mjs";
import {portalTabs} from "../portal-profile.mjs";
import {portalFixture,owner,guest} from "../portal-fixture.mjs";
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

const access="/projects/workspace/access/second",home="/workspace/home";
const direct="/workspace/initiatives/second/";
const setup=f=>directoryFixture(f,[],true);
const inspect=({db,client,slug,viewers})=>reviewedSnapshot(async sql=>(await db.prepare(sql).all()).results,
  {target:{client,slug},receipt:{privateProjects:["second"],viewerRoster:signature([...viewers].sort())},
    config:{bindings:[{name:"PORTAL_GUEST_AUD",type:"plain_text",text:"guest"}]},defaults:portalTabs},owner);

test("organization enrollment copies only approved accounts and preserves every viewer projection and reviewed grant",async t=>{
  const f=await sample(t);
  const {db,send,viewers,grant,json}=f;
  assert.equal((await grant({sendInvite:false})).status,200);
  await f.migrate();
  const {release}=setup(f);
  const before=await inspect(f);
  const projections=async()=>Promise.all([...viewers.map(v=>json(home,v,"view")),json("/shared/",guest,"guest"),
    json("/projects/workspace/viewers/1"),json("/projects/workspace/viewers/11")]);
  const initial=await projections();
  const old=await inventory(db);
  const plan=await release();
  assert.equal(plan.membership.status,"planned");
  assert.equal(plan.membership.owners,1);
  assert.equal(plan.membership.viewers,10);
  assert.equal(plan.membership.guests,1);
  assert.equal(plan.membership.grants,1);
  await assert.rejects(release("wrong"),/exact portfolio/);
  const saved=await release(plan.proof);
  assert.deepEqual(saved.membership,{...plan.membership,status:"current"});
  assert.equal((await release()).status,"current");
  assert.deepEqual(await inspect(f),before);
  assert.deepEqual(await projections(),initial);
  const after=await inventory(db);
  assert.deepEqual(after.slice(0,-1),old.slice(0,-1));
  assert.deepEqual(after.at(-1),[]);
  assert.deepEqual((await db.prepare("SELECT * FROM portal_member_grants").all()).results,old.at(-1));
  assert.equal((await send("/shared/initiatives/second/",viewers[0],undefined,"guest")).status,403);
  assert.equal((await send(home,guest,undefined,"view")).status,403);
  assert.equal((await send("/shared/","unknown@example.org",undefined,"guest")).status,403);
  assert.equal((await send(direct,viewers[0],undefined,"view")).status,200);
  const added=await grant({email:"another@example.org",member:"New teammate",
    projectRevision:(await f.read()).projectRevision,sendInvite:false});
  assert.equal((await added.json()).delivery,"skipped");
  assert.equal((await f.open(f.shared,"another@example.org")).status,200);
  await inspect(f);
});

test("organization sign-in and other initiatives survive removal of the first grant and archiving of its project",async t=>{
  const f=await sample(t);
  const {db,slug,send,json,viewers,view}=f;
  await f.migrate();
  await setup(f).migrate();
  const [viewer,other]=viewers;
  await db.prepare("DELETE FROM viewer_access WHERE email=?").bind(viewer).run();
  assert.equal((await send(view,viewer,undefined,"view")).status,403);
  const one=async()=>{
    for(const data of [await json(home,viewer,"view"),await json("/projects/workspace/viewers/1")]){
      assert.deepEqual(data.plans.map(p=>p.slug),["second"]);
      assert.equal(data.portfolio,false);
    }
  };
  await one();
  await inspect(f);
  await db.prepare("UPDATE projects SET active=0 WHERE slug=?").bind(slug).run();
  await one();
  assert.equal((await send(direct,viewer,undefined,"view")).status,200);
  assert.equal((await send(home,other,undefined,"view")).status,403);
  assert.deepEqual((await json(dashboard)).plans.map(p=>p.slug),["second"]);
  assert.equal((await send(profile)).status,200);
  assert.equal((await send(access)).status,200);
  await db.prepare("UPDATE portal_memberships SET enabled=0 WHERE email=?").bind(viewer).run();
  for(const path of [home,direct])assert.equal((await send(path,viewer,undefined,"view")).status,403);
  assert.equal((await send("/projects/workspace/viewers/1")).status,403);
  await db.prepare("UPDATE portal_memberships SET enabled=0 WHERE id=0").run();
  for(const path of [dashboard,profile,access,"/projects/second"])assert.equal((await send(path)).status,403);
});

test("an owner can enroll a guest for only the second initiative, with no implicit primary access or invitations",async t=>{
  const f=await sample(t);
  const {send,json,open,grant,db,viewers}=f;
  await f.migrate();
  await setup(f).migrate();
  const add={action:"addSignin",email:guest};
  assert.equal((await send(profile,viewers[0],add,"view")).status,401);
  for(const bad of [{sendInvite:true},{email:"not an email"},{audience:"owner"}])
    assert.equal((await send(profile,owner,{...add,...bad})).status,400);
  const {id}=await (await send(profile,owner,add)).json();
  assert.ok(id>10);
  assert.equal((await send(profile,owner,add)).status,409);
  assert.equal((await open("/shared/")).status,403);
  const {snapshot:{review,meetings},viewers:accounts}=await json(access);
  const {revision}=accounts.find(row=>row.id===id);
  const input={action:"grant",id,revision,email:guest,projectRevision:"v2",tabs:portalTabs,files:[],member:"Teammate 3",
    version:null,selection:"1".repeat(review.workspace.team.length+review.rows.length+meetings.length)};
  assert.equal((await send(access,owner,input)).status,200);
  assert.equal((await open()).status,403);
  assert.equal((await send(home,guest,undefined,"view")).status,403);
  assert.equal((await open("/shared/initiatives/second/")).status,200);
  assert.deepEqual((await json("/shared/",guest,"guest")).plans.map(p=>p.slug),["second"]);
  assert.equal((await json("/projects/workspace/viewers/"+id)).plans.length,1);
  assert.equal(await db.prepare("SELECT 1 FROM viewer_access WHERE email=?").bind(guest).first(),null);
  await inspect(f);
  const result=await grant({sendInvite:false});
  assert.equal((await result.json()).delivery,"skipped");
  assert.equal((await json("/shared/",guest,"guest")).plans.length,2);
  assert.equal((await db.prepare("SELECT id FROM viewer_access WHERE email=?").bind(guest).first()).id,id);
  const latest=(await json(access)).viewers.find(v=>v.id===id);
  const change={...input,version:latest.version,projectRevision:"v2",selection:null,action:"update",tabs:["tasks"]};
  assert.equal((await send(access,owner,change)).status,200);
  assert.equal((await send(access,owner,change)).status,409);
  assert.deepEqual((await json(access)).viewers.find(v=>v.id===id).tabs,["tasks"]);
});

test("revoked organization membership closes saved viewer and PDF links across both initiatives",async t=>{
  const f=await sample(t);
  const {db,send,json,slug,viewers,files,profile:review}=f;
  await f.migrate();
  await setup(f).migrate();
  const reader=viewers[0];
  const doc=JSON.parse((await db.prepare("SELECT document FROM projects WHERE slug='second'").first()).document).library.items[0];
  const key="/files/"+doc.digest;
  await files.put("projects/second"+key,await (await files.get("projects/"+slug+key)).arrayBuffer());
  const {viewers:accounts,revision:projectRevision}=await json(access);
  const {revision,version,id,assigned:member}=accounts.find(a=>a.email===reader);
  const change={action:"update",email:reader,revision,version,id,member,projectRevision,selection:null,tabs:portalTabs,files:[doc.id]};
  assert.equal((await send(access,owner,change)).status,200);
  await db.prepare("UPDATE viewer_access SET tabs=? WHERE id=?").bind(JSON.stringify(portalTabs),id).run();
  const paths=[direct,direct+"library/"+doc.id+".pdf",Object.keys(review.pdf)[0],f.view,home];
  for(const path of paths)assert.equal((await send(path,reader,undefined,"view")).status,200);
  const data=await json(home,reader,"view");
  assert.equal(data.plans.length,2);
  assert.deepEqual(data.plans.map(p=>p.library.length),[5,1]);
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE|@example|digest/);
  assert.equal((await send(paths[1],viewers[1],undefined,"view")).status,403);
  await db.prepare("UPDATE portal_memberships SET enabled=0 WHERE id=?").bind(id).run();
  for(const path of paths)assert.equal((await send(path,reader,undefined,"view")).status,403);
  assert.equal((await send("/projects/workspace/viewers/"+id+"/second/library/"+doc.id+".pdf")).status,403);
  assert.equal((await send(f.editor+"/preview/"+id)).status,403);
  assert.equal((await send(f.editor,reader,{action:"save"},"view")).status,401);
  assert.equal((await send(access,reader,change,"view")).status,401);
});

test("membership proof rejects concurrent changes and activation rolls back on a failed transfer",async t=>{
  const f=await sample(t);
  await f.migrate();
  const {release,entry}=setup(f);
  const old=await release();
  await f.db.prepare("UPDATE viewer_access SET tabs='[]' WHERE id=1").run();
  await assert.rejects(release(old.proof),/exact portfolio/);
  const initial=await inventory(f.db);
  const api=entry.operator.api;
  entry.operator.api=async(path,options)=>{
    if(options?.body?.sql?.startsWith("INSERT INTO portal_organizations"))
      await f.db.prepare("CREATE TRIGGER test_fail BEFORE INSERT ON portal_member_grants BEGIN SELECT RAISE(ABORT,'test'); END").run();
    return api(path,options);
  };
  await assert.rejects(release((await release()).proof));
  assert.deepEqual(await inventory(f.db),initial);
  for(const table of ["portal_organizations","portal_memberships","portal_member_grants"])
    assert.equal(await f.db.prepare("SELECT * FROM "+table).first(),null);
  assert.equal((await f.send(direct,f.viewers[0],undefined,"view")).status,200);
});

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
