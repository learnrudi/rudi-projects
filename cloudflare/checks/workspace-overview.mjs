import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {examplePlans} from "../../scripts/examples.mjs";

const staff="staff@example.org";
async function setup(t){
  const w=await fixture();
  t.after(w.dispose);
  const post=(action,fields={},email=owner)=>w.send("/workspace/api",email,{action,...fields},origin);
  const list=async(email=owner)=>(await post("list",{dashboard:true},email)).json();
  const [plan]=examplePlans();
  plan.tasks.find(row=>row.id==="package").assignee="Build Agent, Test Agent";
  const {slug}=await (await post("save",{plan})).json();
  return {post,list,slug,db:w.db,plan,send:w.send};
}

test("Overview follows confirmed human links, deduplicates shared work and leaves grants unchanged",async t=>{
  const {post,list,slug,db,plan}=await setup(t);
  const {plans:[project],portfolio}=await list();
  assert.equal(portfolio,false);
  assert.equal(project.me,undefined);
  assert.equal(project.tasks.length,plan.tasks.length);
  assert.equal(project.tasks.some(task=>task.mine),false);
  const link={slug,planRevision:project.planRevision,member:"Sam Lee"};
  assert.equal((await post("linkSelf",link,staff)).status,403);
  assert.equal((await post("linkSelf",{...link,email:staff})).status,400);
  assert.equal((await post("linkSelf",{...link,member:"Build Agent"})).status,409);
  assert.equal((await post("linkSelf",{...link,planRevision:"old"})).status,409);
  assert.equal((await post("linkSelf",link)).status,200);
  assert.equal((await post("linkSelf",link)).status,409);
  await post("save",{plan:{...plan,name:"Another initiative"}});
  const state=await list();
  const current=state.plans.find(p=>p.slug===slug);
  assert.equal(state.portfolio,true);
  assert.equal(current.me,"Sam Lee");
  assert.equal(current.tasks.find(task=>task.id==="review").mine,"direct");
  assert.deepEqual(current.tasks.filter(task=>task.id==="package").map(task=>task.mine),["supervised"]);
  assert.ok(!state.plans.find(p=>p.slug!==slug).tasks.some(task=>task.mine));
  assert.equal((await post("unlinkSelf",{...link,linkVersion:"old"})).status,409);
  assert.equal((await post("unlinkSelf",{...link,linkVersion:current.linkVersion})).status,200);
  assert.equal((await db.prepare("SELECT count(*) n FROM project_tab_access").first()).n,0);
  assert.equal((await db.prepare("SELECT revision FROM projects WHERE slug=?").bind(slug).first()).revision,link.planRevision);
});

test("One task completion updates Overview once even after a conflicting retry",async t=>{
  const {post,list,slug,send,plan}=await setup(t);
  const {plans:[before]}=await list();
  const link={slug,planRevision:before.planRevision,member:"Sam Lee"};
  assert.equal((await post("linkSelf",link)).status,200);
  const edit={revision:before.planRevision,plan};
  const task=plan.tasks.find(t=>t.id==="review");
  task.status="Done";
  const save=()=>send("/workspace/plans/"+slug,owner,edit);
  assert.equal((await save()).status,200);
  assert.equal((await save()).status,409);
  const {plans:[after]}=await list();
  assert.notEqual(after.planRevision,before.planRevision);
  assert.equal(after.me,link.member);
  assert.equal(after.total,before.total);
  assert.equal(after.done,before.done+1);
  assert.equal(after.tasks.filter(t=>t.mine==="direct"&&t.status!=="Done").length,0);
  assert.deepEqual(after.tasks.filter(t=>t.id==="review").map(t=>t.status),["Done"]);
});

test("Overview never returns a hidden schedule, hidden names, pending or revoked work",async t=>{
  const {post,list,slug,db}=await setup(t);
  const {code}=await (await post("invite",{slug,email:staff,role:"viewer"})).json();
  assert.equal((await list(staff)).plans.length,0);
  await post("accept",{code},staff);
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  await run("INSERT INTO project_signin_links VALUES(?,?,?,?)",slug,staff,"Sam Lee","opaque");
  const set=tabs=>run("INSERT OR REPLACE INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at) VALUES(?,?,?,1,'owner','now')",slug,staff,JSON.stringify(tabs));
  await set(["tasks"]);
  const limited=await list(staff);
  assert.equal(limited.units,undefined);
  assert.equal(limited.portfolio,false);
  assert.ok(limited.plans[0].tasks.length);
  assert.equal(limited.plans[0].scheduleTab,"tasks");
  assert.doesNotMatch(JSON.stringify(limited),/Sam Lee|Build Agent|assignee|supervisor|opaque|skills|permissions":|comments|notes":/);
  await set(["team"]);
  const team=(await list(staff)).plans[0];
  assert.equal(team.scheduleVisible,false);
  assert.deepEqual(team.tasks,[]);
  assert.equal(team.nextTask,null);
  assert.equal(team.total,0);
  assert.equal(team.linkVersion,undefined);
  assert.doesNotMatch(JSON.stringify(team),/Check a revoked editor|access-report|notes":/);
  await set(["team","gantt"]);
  assert.equal((await list(staff)).plans[0].tasks.find(t=>t.id==="revoke").mine,"supervised");
  await set([]);
  assert.deepEqual((await list(staff)).plans,[]);
  await run("UPDATE members SET enabled=0 WHERE project=? AND email=?",slug,staff);
  assert.deepEqual((await list(staff)).plans,[]);
});

test("status changes require a current owner, preserve work and survive normal plan edits",async t=>{
  const {post,list,slug,db,send,plan}=await setup(t);
  const current=async()=>(await list()).plans[0];
  const read=async()=>db.prepare("SELECT document,active FROM projects").first();
  const before=await read();
  const {planRevision,status}=await current();
  assert.equal(status,"Active");
  const pause={slug,planRevision,status:"Paused"};
  const set=(fields,email)=>post("setInitiativeStatus",fields,email);
  assert.equal((await set(pause,staff)).status,403);
  assert.equal((await set({...pause,status:"Completed"})).status,400);
  assert.equal((await set({...pause,extra:1})).status,400);
  assert.equal((await set(pause)).status,200);
  assert.deepEqual(await read(),before);
  assert.equal((await set(pause)).status,409);
  const paused=await current();
  assert.equal(paused.status,"Paused");
  plan.name="Still paused";
  assert.equal((await send("/workspace/plans/"+slug,owner,{revision:paused.planRevision,plan})).status,200);
  const edited=await current();
  assert.equal(edited.status,"Paused");
  const change=status=>set({slug,planRevision:edited.planRevision,status});
  const race=await Promise.all([change("Archived"),change("Archived")]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const archived=await current();
  assert.equal(archived.status,"Archived");
  assert.equal((await set({slug,planRevision:archived.planRevision,status:"Automatic"})).status,200);
  const restored=await current();
  assert.equal(restored.status,"Active");
  assert.deepEqual(restored.tasks,paused.tasks);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await set({...pause,planRevision:restored.planRevision})).status,409);
  const events=await db.prepare("SELECT count(*) AS n FROM plan_activity WHERE details->>'$.lifecycle' IS NOT NULL").first();
  assert.equal(events.n,3);
});

test("Units use independent revisions and never move, grant or overwrite an initiative",async t=>{
  const {post,list,slug,db}=await setup(t);
  const initial=await list();
  assert.equal(initial.units.enabled,false);
  const enable={enabled:true,version:null};
  assert.equal((await post("configureUnits",enable,staff)).status,403);
  assert.equal((await post("configureUnits",enable)).status,200);
  assert.equal((await post("configureUnits",enable)).status,409);
  const {units}=await list();
  const {version}=units;
  assert.equal(units.items.length,4);
  assert.equal((await post("createUnit",{name:"  education  ",version})).status,409);
  assert.equal((await post("createUnit",{name:"  ",version})).status,400);
  assert.equal((await post("createUnit",{name:"Research",version})).status,201);
  const {id,revision}=(await list()).units.items.find(unit=>unit.name==="Research");
  const target={id,version,revision,slug,assignment:0};
  assert.equal((await post("assignUnit",target,staff)).status,403);
  assert.equal((await post("assignUnit",target)).status,200);
  assert.equal((await post("assignUnit",target)).status,409);
  assert.equal((await post("renameUnit",{id,revision,version,name:"Design"})).status,200);
  assert.equal((await post("assignUnit",{...target,assignment:1})).status,409);
  const {plans:[saved]}=await list();
  assert.equal(saved.unitId,id);
  assert.equal(saved.planRevision,initial.plans[0].planRevision);
  assert.equal(saved.clientId,undefined);
  assert.equal((await post("configureUnits",{version,enabled:false})).status,200);
  const hidden=await list();
  assert.equal(hidden.plans[0].unitId,undefined);
  assert.deepEqual(hidden.units.items,[]);
  const clear={id:null,version,slug,assignment:1};
  assert.equal((await post("assignUnit",clear)).status,409);
  await post("configureUnits",{version:hidden.units.version,enabled:true});
  const restored=await list();
  assert.equal(restored.plans[0].unitId,id);
  assert.equal((await post("assignUnit",{...clear,version:restored.units.version})).status,200);
  assert.equal((await list()).plans[0].unitId,null);
  await db.prepare("UPDATE projects SET active=0 WHERE slug=?").bind(slug).run();
  assert.equal((await post("assignUnit",{...target,version:restored.units.version,revision:2,assignment:2})).status,409);
});

test("retirement checks every handoff, access and revision before archiving once",async t=>{
  const {post,list,slug,db,plan}=await setup(t);
  const {slug:other}=await (await post("save",{plan:{...plan,name:"Successor"}})).json();
  const {plans}=await list();
  const {planRevision}=plans.find(p=>p.slug===slug);
  const successor={slug:other,revision:plans.find(p=>p.slug===other).planRevision};
  const fields={slug,planRevision};
  const before=()=>db.prepare("SELECT slug,document,active FROM projects ORDER BY slug").all().then(r=>r.results);
  const original=await before();
  assert.equal((await post("reviewRetirement",fields,staff)).status,403);
  const review=await (await post("reviewRetirement",fields)).json();
  assert.deepEqual(review.tasks.map(t=>t.id),plan.tasks.filter(t=>t.status!=="Done").map(t=>t.id));
  const decisions=review.tasks.map(({id})=>({id,choice:"Transferred",target:id}));
  const commit=(changes={},who)=>post("retireInitiative",{...fields,reason:"Consolidated",decisions,checked:true,successor,...changes},who);
  assert.equal((await commit({},staff)).status,403);
  for(const bad of [{checked:false},{successor:null},{reason:"Completed"},{reason:"Unknown"},{decisions:[]},
    {decisions:decisions.map(()=>decisions[0])},{successor:{slug,revision:planRevision}},{status:"Done"}])
    assert.equal((await commit(bad)).status,400);
  assert.equal((await commit({successor:{...successor,revision:"old"}})).status,409);
  assert.equal((await commit({decisions:decisions.map(d=>({...d,target:"missing"}))})).status,409);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(other).run();
  assert.equal((await commit()).status,409);
  await db.prepare("UPDATE members SET enabled=1 WHERE project=?").bind(other).run();
  const race=await Promise.all([commit(),commit()]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const archived=(await list()).plans.find(p=>p.slug===slug);
  assert.equal(archived.status,"Archived");
  const receipts=await db.prepare("SELECT details FROM plan_activity WHERE details->>'$.lifecycle'='Archived'").all();
  assert.equal(receipts.results.length,1);
  assert.deepEqual(JSON.parse(receipts.results[0].details).retirement,{reason:"Consolidated",successor,decisions,checked:true});
  assert.equal((await post("setInitiativeStatus",{slug,planRevision:archived.planRevision,status:"Automatic"})).status,200);
  assert.deepEqual(await before(),original);
});

test("new dependencies or unfinished runs hold retirement after preview",async t=>{
  const {post,list,slug,db,plan}=await setup(t);
  const {plans:[{planRevision}]}=await list();
  const review=async()=> (await post("reviewRetirement",{slug,planRevision})).json();
  const decisions=(await review()).tasks.map(({id})=>({id,choice:"Deferred"}));
  const commit=()=>post("retireInitiative",{slug,planRevision,successor:null,reason:"Abandoned",decisions,checked:true});
  const {slug:other}=await (await post("save",{plan:{...plan,name:"Dependent"}})).json();
  const ref={workspace:"00000000-0000-4000-8000-000000000001",project:slug.slice(2),task:decisions[0].id};
  const set=refs=>db.prepare("UPDATE projects SET document=json_set(document,'$.tasks[0].prerequisites',json(?),'$.tasks[0].status','Planned') WHERE slug=?")
    .bind(JSON.stringify(refs),other).run();
  await set([ref]);
  assert.equal((await review()).dependent,true);
  assert.equal((await commit()).status,409);
  await set([]);
  const record=(v,state)=>db.prepare("INSERT INTO operation_records(project,record,kind,version,document,actor,request_key,fingerprint,action) VALUES(?,'id','run',?,?,'owner',?,'fixture','step')")
    .bind(slug,v,JSON.stringify({steps:[{state}]}),String(v)).run();
  await record(1,"Pending");
  assert.equal((await review()).running,true);
  assert.equal((await commit()).status,409);
  await record(2,"Done");
  assert.equal((await commit()).status,200);
});

test("guided retirement preserves campaigns and recurring Operations through restore",async t=>{
  const {post,list}=await setup(t);
  for(const plan of examplePlans().slice(1)){
    const {slug}=await (await post("save",{plan})).json();
    const current=async()=>(await list()).plans.find(p=>p.slug===slug);
    const before=await current();
    assert.equal(before.type,plan.type);
    const fields={slug,planRevision:before.planRevision};
    const review=await (await post("reviewRetirement",fields)).json();
    const decisions=review.tasks.map(({id})=>({id,choice:"Deferred"}));
    const retire=await post("retireInitiative",{...fields,reason:"Abandoned",successor:null,decisions,checked:true});
    assert.equal(retire.status,200);
    const archived=await current();
    assert.equal(archived.status,"Archived");
    assert.equal((await post("reviewRetirement",{slug,planRevision:archived.planRevision})).status,409);
    assert.equal((await post("setInitiativeStatus",{slug,planRevision:archived.planRevision,status:"Automatic"})).status,200);
    const restored=await current();
    assert.equal(restored.status,before.status);
    assert.deepEqual(restored.tasks,before.tasks);
  }
});
