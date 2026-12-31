import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner} from "../workspace-fixture.mjs";
import {createPlan,validatePlan,changeRetirement} from "../../src/plan.mjs";
import {versionSnapshot,compareVersions,restoreScope} from "../../src/initiative-versions.mjs";
import {upgradeD1Schema} from "../schema-upgrades.mjs";
import {relationshipInventory} from "../relationships-inventory.mjs";

function task(id,name,kind="work"){
  return {id,name,group:"Planning",kind,status:"Planned",start:"2027-02-01",end:"2027-02-01",
    needs:[],notes:"Evidence "+id,assignee:"",lead:""};
}
function sample(type){
  const plan=createPlan("Open day","2027-02",type,"Jordan Example");
  plan.objective="Build a community garden";
  plan.strategy="Work with schools";
  plan.tasks=[task("seed","Buy seeds"),{...task("soil","Plant beds"),needs:["seed"]},task("yes","Approve site","decision")];
  return validatePlan(plan);
}

test("scope restores preserve decisions, progress, evidence and later work",()=>{
  const plan=sample("role"),before=versionSnapshot(plan);
  plan.tasks[0].name="Purchase seeds";
  plan.tasks[0].status="Done";
  plan.tasks[1].name="Plant boxes";
  plan.tasks[1].notes="Keep me";
  plan.tasks[2].status="Done";
  plan.tasks.push({...task("run","Weekly visit"),cadence:"weekly"});
  plan.team[0].name="New owner";
  plan.team[1].supervisor="New owner";
  const next=restoreScope(plan,before);
  assert.equal(next.tasks[1].name,"Plant beds");
  assert.equal(next.tasks[1].notes,"Keep me");
  assert.deepEqual(next.team,plan.team);
  for(const i of [0,2,3])assert.deepEqual(next.tasks[i],plan.tasks[i]);
  assert.equal(before.tasks[0].name,"Buy seeds");
  assert.equal(before.tasks[2].status,"Planned");
  assert.equal(before.team,undefined);
  assert.deepEqual(compareVersions(before,before),[]);
  assert.throws(()=>restoreScope(sample("campaign"),before),/Incompatible/);
  plan.tasks.shift();
  plan.tasks[0].needs=[];
  assert.throws(()=>restoreScope(plan,before),/missing/);
});

async function setup(t){
  const app=await fixture();
  t.after(app.dispose);
  const {db,send}=app;
  async function open(type,index){
    const slug="w-"+String(index).repeat(64);
    const path="/workspace/plans/"+slug;
    const plan=sample(type);
    await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,'rudi-online','initial',?,1)")
      .bind(slug,JSON.stringify(plan)).run();
    await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
    const read=async()=>db.prepare("SELECT revision,document FROM projects WHERE slug=?").bind(slug).first();
    const post=(data,email=owner)=>send(path+"/versions",email,data);
    const history=(n,email=owner,body)=>send(path+"/versions/"+n,email,body);
    return {slug,plan,read,post,history,page:()=>send(path),edit:(revision,plan)=>send(path,owner,{revision,plan,
      supportsTaskLinks:true,supportsConnections:true,supportsTaskSources:true})};
  }
  const query=async sql=>(await db.prepare(sql).all()).results;
  return {open,db,query};
}
const save={action:"save",revision:"initial",head:0,label:"First plan",reason:"Agree on the scope"};

test("only a current owner can create and read isolated, append-only versions",async t=>{
  const {db,open,query}=await setup(t);
  const a=await open("project",1),b=await open("campaign",2);
  assert.equal((await a.post(save)).status,503);
  assert.doesNotMatch(await (await a.page()).text(),/<body[^>]*data-versions=/);
  await upgradeD1Schema(db,"rudi");
  const before=await relationshipInventory(query);
  assert.match(await (await a.page()).text(),/<body[^>]*data-versions=/);
  for(const data of [{...save,label:" "},{...save,reason:""},{...save,snapshot:{}},{...save,head:-1}])
    assert.equal((await a.post(data)).status,400);
  assert.equal((await a.post(save,"")).status,401);
  assert.equal((await a.post(save,"guest@example.org")).status,403);
  const status=await Promise.all([a.post(save),a.post(save)]);
  assert.deepEqual(status.map(s=>s.status).sort(),[200,409]);
  assert.notEqual((await relationshipInventory(query)).history,before.history);
  assert.equal((await b.post({action:"view",revision:"initial",head:0,from:1})).status,404);
  assert.equal((await a.read()).revision,"initial");
  for(const sql of ["UPDATE initiative_version_records SET label='x'","DELETE FROM initiative_version_records",
      "INSERT OR REPLACE INTO initiative_version_records SELECT * FROM initiative_version_records"])
    await assert.rejects(db.prepare(sql).run());
  const list={action:"list",revision:"initial"};
  const found=await (await a.post(list)).json();
  assert.equal(found.versions.length,1);
  assert.equal(found.versions[0].snapshot,undefined);
  assert.equal(found.versions[0].actor,undefined);
  assert.doesNotMatch(JSON.stringify(await query("SELECT details FROM plan_activity")),/Evidence|Agree on/);
  await db.prepare("UPDATE members SET role='viewer' WHERE project=?").bind(a.slug).run();
  assert.equal((await a.post(list)).status,403);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await a.post(save)).status,403);
});

test("all initiative types compare saved and current scope, preview and restore atomically",async t=>{
  const {db,open,query}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  for(const [i,type] of ["project","campaign","role"].entries()){
    const {plan,read,edit,post}=await open(type,i+1);
    assert.equal((await post(save)).status,200);
    plan.objective="New goal";
    plan.tasks[1].name="Plant orchard";
    plan.tasks[1].needs=[];
    plan.tasks[1].notes="New evidence";
    plan.tasks[2].status="Done";
    plan.tasks.push(task("later","New task"));
    assert.equal((await edit("initial",plan)).status,200);
    const current=await read(),revision=current.revision;
    assert.equal((await post({...save,head:1})).status,409);
    const journal=await (await post({action:"list",revision})).json();
    assert.equal(journal.head,2);
    assert.equal(journal.menu.rows[0].automatic,true);
    assert.equal(journal.menu.rows[0].named,false);
    const args={revision,head:2,from:1};
    for(const to of [0,2]){
      const {changes}=await (await post({...args,action:"compare",to})).json();
      assert.deepEqual(changes.map(c=>c.change),["Changed","Changed","Changed","Added"]);
      assert.equal(changes[1].values.find(f=>f.key==="name").after,"Plant orchard");
    }
    const view=await (await post({...args,action:"view"})).json();
    assert.equal(view.snapshot.tasks[2].status,"Planned");
    const preview=await (await post({...args,action:"preview"})).json();
    assert.deepEqual(preview.changes.map(c=>c.area),["Brief","Task"]);
    const restore={...args,action:"restore",review:preview.review,reason:"Keep the garden plan"};
    assert.equal((await post({...restore,review:"wrong"})).status,409);
    assert.equal((await post({...restore,plan})).status,400);
    assert.deepEqual(await read(),current);
    assert.equal((await post(restore)).status,200);
    assert.equal((await post(restore)).status,409);
    const restored=await read(),after=JSON.parse(restored.document);
    assert.notEqual(restored.revision,revision);
    assert.equal(after.objective,"Build a community garden");
    assert.equal(after.tasks[1].name,"Plant beds");
    assert.deepEqual(after.tasks[1].needs,["seed"]);
    assert.equal(after.tasks[1].notes,"New evidence");
    assert.equal(after.tasks[2].status,"Done");
    assert.equal(after.tasks[3].id,"later");
    const old=await (await post({action:"view",revision:restored.revision,head:3,from:2})).json();
    assert.equal(old.snapshot.brief.objective,"New goal");
    assert.equal((await query("SELECT * FROM initiative_version_records")).length,3*(i+1));
  }
});

test("a competing edit invalidates review and receipt failures leave no partial restore",async t=>{
  const {db,open,query}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {read,post,edit,plan}=await open("project",1);
  assert.equal((await post(save)).status,200);
  plan.objective="Revised objective";
  assert.equal((await edit("initial",plan)).status,200);
  const review=async()=>{
    const input={action:"preview",revision:(await read()).revision,head:2,from:1};
    const response=await post(input);
    assert.equal(response.status,200);
    return {...input,action:"restore",reason:"Recover the original goal",review:(await response.json()).review};
  };
  const stale=await review();
  plan.tasks[0].notes="Concurrent evidence";
  assert.equal((await edit(stale.revision,plan)).status,200);
  const current=await read(),fresh=await review();
  assert.equal((await post(stale)).status,409);
  assert.equal((await post({...stale,revision:current.revision})).status,409);
  await db.prepare("CREATE TRIGGER fail_log BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'fixture'); END").run();
  const events=await query("SELECT * FROM plan_activity");
  assert.equal((await post(fresh)).ok,false);
  assert.deepEqual(await read(),current);
  assert.equal((await query("SELECT number FROM initiative_version_records")).length,2);
  assert.deepEqual(await query("SELECT * FROM plan_activity"),events);
  await db.prepare("DROP TRIGGER fail_log").run();
  await db.prepare("UPDATE organization_accounts SET enabled=0").run();
  assert.equal((await post(fresh)).status,403);
  assert.deepEqual(await read(),current);
});

test("an unchanged preview and a cross-initiative version cannot overwrite a plan",async t=>{
  const {open,db}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {read,post}=await open("role",3);
  const original=await read();
  await post(save);
  const input={action:"preview",revision:"initial",head:1,from:1};
  const {review,changes}=await (await post(input)).json();
  assert.deepEqual(changes,[]);
  assert.equal((await post({...input,action:"restore",reason:"Repeat",review})).status,409);
  assert.equal((await post({...input,from:2})).status,404);
  assert.deepEqual(await read(),original);
});

test("restoring scope retains new decision gates and refuses loops through a parent",()=>{
  const plan=sample("project");
  const prior=versionSnapshot(plan);
  plan.tasks[1].needs=["yes"];
  assert.deepEqual(restoreScope(plan,prior).tasks[1].needs,["yes","seed"]);
  plan.tasks.push({...task("parent","Prepare beds"),needs:["soil"]});
  plan.tasks[0].parentId="parent";
  plan.tasks[1].needs=[];
  assert.throws(()=>restoreScope(plan,prior),/Unverified restored dependency/);
});

test("references and notes survive as evidence without snapshotting file contents or access",()=>{
  const plan=sample("project");
  plan.library={items:[{id:"item",title:"Schedule",taskIds:["soil"],data:"private bytes",digest:"abc"}]};
  const version=versionSnapshot(plan);
  assert.deepEqual(version.evidence,[{id:"item",title:"Schedule",taskIds:["soil"],digest:"abc"}]);
  assert.equal(version.tasks[1].notes,"Evidence soil");
  plan.library.items[0].taskIds=[];
  assert.deepEqual(version.evidence[0].taskIds,["soil"]);
  assert.equal(compareVersions(version,versionSnapshot(plan))[0].area,"Library");
});

test("history uses an isolated viewer document and rechecks owner access on each navigation",async t=>{
  const {db,open}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  for(const [i,type] of ["project","campaign","role"].entries()){
    const {plan,edit,slug,post,history,read}=await open(type,i+1);
    const decisions=plan.tabs?.find(t=>t.id==="custom-decisions");
    if(decisions)decisions.items=[{name:"Choose a room",notes:"Green room",done:true}];
    await edit("initial",plan);
    const original=await read();
    assert.equal((await post({...save,revision:original.revision,label:"Scope </script>"})).status,200);
    plan.objective="Confidential later direction";
    assert.equal((await edit(original.revision,plan)).status,200);
    const current=await read();
    const response=await history(1);
    assert.equal(response.status,200);
    const html=await response.text();
    assert.match(html,/<body[^>]*data-project-role="viewer"[^>]*data-preview="History"/);
    assert.doesNotMatch(html,/Confidential later direction|Scope <\/script>|Jordan Example|Agree on the scope/);
    const {plan:past,edition}=JSON.parse(html.match(/id="baseline">([^<]+)<\/script>/)[1]);
    assert.equal(edition,"history-1");
    assert.equal(past.objective,"Build a community garden");
    assert.deepEqual(past.team,[]);
    if(decisions)assert.equal(past.tabs.find(t=>t.id==="custom-decisions").items[0].notes,"Green room");
    assert.equal((await history(3)).status,404);
    assert.equal((await history(1,"")).status,401);
    assert.equal((await history(1,"guest@example.org")).status,403);
    assert.equal((await history(1,owner,{revision:current.revision,plan})).status,405);
    assert.equal((await edit(edition,past)).status,409);
    assert.deepEqual(await read(),current);
    await db.prepare("UPDATE members SET role='viewer' WHERE project=?").bind(slug).run();
    assert.equal((await history(1)).status,404);
  }
});

test("a scope restore cannot revive, edit or reprioritize retired work",()=>{
  const original=sample("project");
  const first=versionSnapshot(original);
  original.tasks[0].priority="High";
  original.tasks[1].name="Keep the current record";
  original.tasks[1].priority="Low";
  const live=changeRetirement(original,"soil",{retireReason:"Scope changed",retiredBy:"Ari"});
  live.objective="Plant trees";
  const restored=restoreScope(live,first);
  assert.equal(restored.objective,first.brief.objective);
  assert.deepEqual(restored.tasks,live.tasks);
  assert.equal(restored.tasks[0].priority,"High");
  assert.equal(restored.tasks[1].retired.reason,"Scope changed");
  const retiredVersion=versionSnapshot(live);
  const reopened=changeRetirement(live,"soil",{restore:true});
  reopened.tasks[1].name="New work after reinstatement";
  assert.deepEqual(restoreScope(reopened,retiredVersion).tasks,reopened.tasks);
});

test("the sidebar keeps one current plan, guards concurrent renames and can recover older versions",async t=>{
  const {db,open,query}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {plan,read,post,edit,history}=await open("project",1);
  const menu=async()=>(await (await post({action:"list",revision:(await read()).revision})).json()).menu;
  assert.equal((await menu()).rows[0].number,0);
  assert.equal((await post(save)).status,200);
  plan.tasks[0].notes="Check the new garden location";
  assert.equal((await edit("initial",plan)).status,200);
  assert.deepEqual((await menu()).rows.map(r=>r.current),[true,false]);
  const live=await read();
  assert.equal((await post({...save,head:1,revision:live.revision,label:"Second site"})).status,200);
  const list=await menu();
  assert.deepEqual(list.rows.map(r=>r.current),[true,false]);
  const first={head:2,revision:list.stamp,from:1};
  const rename={...first,action:"rename",label:"School garden"};
  const review=await (await post({...first,action:"preview"})).json();
  assert.equal((await post(rename,"guest@example.org")).status,403);
  assert.equal((await post({...rename,label:" "})).status,400);
  assert.equal((await post(rename)).status,200);
  assert.equal((await post(rename)).status,409);
  const renamed=await menu();
  assert.equal(renamed.rows[1].label,rename.label);
  assert.equal((await query("SELECT label FROM initiative_version_records WHERE number=1"))[0].label,save.label);
  const fresh={...first,revision:renamed.stamp};
  assert.equal((await post({...fresh,action:"restore",review:review.review,reason:"Outdated"})).status,409);
  assert.equal((await post({...fresh,action:"trash",from:2})).status,409);
  assert.equal((await post({...fresh,action:"trash"})).status,200);
  const trashed=await menu();
  assert.equal(trashed.trash,1);
  assert.equal(trashed.rows.length,1);
  assert.equal((await post({action:"list",revision:trashed.stamp})).status,409);
  assert.equal((await history(1)).status,404);
  for(const action of ["view","preview"]){
    assert.equal((await post({...fresh,action,revision:trashed.stamp})).status,404);
  }
  assert.equal((await post({...fresh,action:"recover",revision:trashed.stamp,from:0})).status,200);
  assert.equal((await history(1)).status,200);
  assert.deepEqual((await menu()).rows,renamed.rows);
  assert.deepEqual(await read(),live);
});

test("private copies keep retired status without carrying people or audit history",async t=>{
  const {db,open}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {slug,post,plan}=await open("project",3);
  plan.tasks[0].lead="Private lead";
  plan.tasks[0].comments=[{text:"Private comment",at:"2025-01-01T00:00:00.000Z"}];
  const retire={retireReason:"Private reason",retiredBy:"Private name",replacementId:"seed"};
  const first=changeRetirement(plan,"soil",retire);
  const restored=changeRetirement(first,"soil",{restore:true});
  const source=changeRetirement(restored,"soil",retire);
  source.tasks[1].retired.at="2025-02-01T00:00:00.000Z";
  await db.prepare("UPDATE projects SET document=? WHERE slug=?").bind(JSON.stringify(source),slug).run();
  assert.equal((await post(save)).status,200);
  const {menu}=await (await post({action:"list",revision:"initial"})).json();
  for(const from of [0,1]){
    const copy={action:"copy",from,head:1,revision:menu.stamp,label:"New plan",requestId:crypto.randomUUID()};
    const result=await post(copy);
    assert.equal(result.status,200);
    const created=await result.json();
    const tasks=JSON.parse(await db.prepare("SELECT document FROM projects WHERE slug=?").bind(created.slug).first("document")).tasks;
    assert.equal(tasks[0].lead,"");
    assert.equal(tasks[1].retirementHistory,undefined);
    assert.ok(tasks[1].retired);
    assert.equal(tasks[1].retired.replacementId,undefined);
    assert.doesNotMatch(JSON.stringify(tasks),/Private|2025-02-01/);
    const again=await post(copy);
    assert.equal(again.status,200);
    assert.equal((await again.json()).slug,created.slug);
  }
});

test("private copies are retry-safe and omit team assignments, sharing and source history",async t=>{
  const {db,open,query}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {post,read,plan,edit}=await open("project",1);
  plan.tasks[0].assignee="Jordan Example";
  assert.equal((await edit("initial",plan)).status,200);
  const live=await read();
  assert.equal((await post({...save,revision:live.revision})).status,200);
  const {menu}=await (await post({action:"list",revision:live.revision})).json();
  const copy={action:"copy",head:1,revision:menu.stamp,from:1,label:"My private plan",requestId:crypto.randomUUID()};
  assert.equal((await post(copy,"guest@example.org")).status,403);
  assert.equal((await post({...copy,requestId:"wrong"})).status,400);
  const result=await post(copy);
  assert.equal(result.status,200);
  const {slug}=await result.json();
  assert.equal((await (await post(copy)).json()).slug,slug);
  const row=await db.prepare("SELECT document FROM projects WHERE slug=?").bind(slug).first();
  const duplicate=JSON.parse(row.document);
  assert.equal(duplicate.name,copy.label);
  assert.equal(duplicate.tasks[0].assignee,"");
  assert.deepEqual(duplicate.team,[]);
  const roles=await db.prepare("SELECT role FROM members WHERE project=?").bind(slug).all();
  assert.deepEqual(roles.results,[{role:"owner"}]);
  assert.equal((await query("SELECT * FROM initiative_version_records")).length,1);
  assert.equal((await query("SELECT * FROM projects WHERE client='rudi-online'")).length,2);
  assert.deepEqual(await read(),live);
});

test("filed web plans stay outside private history until explicitly unfiled",async t=>{
  const {db,open,query}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {slug,edit,read,plan}=await open("project",4);
  await db.prepare("INSERT INTO workspace_clients VALUES('fixture',?,'Test','test',1)").bind(owner).run();
  await db.prepare("INSERT INTO workspace_client_plans VALUES(?,?,'fixture',1)").bind(owner,slug).run();
  plan.objective="Filed work";
  assert.equal((await edit("initial",plan)).status,200);
  assert.equal((await query("SELECT * FROM initiative_version_records")).length,0);
  await db.prepare("UPDATE workspace_client_plans SET client_id=NULL WHERE project=?").bind(slug).run();
  plan.objective="New objective";
  assert.equal((await edit((await read()).revision,plan)).status,200);
  assert.equal((await query("SELECT * FROM initiative_version_records")).length,2);
});

test("losing checkpoint access during a web save rolls back every change",async t=>{
  const {db,open,query}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {edit,read,plan}=await open("project",2);
  const initial=await read();
  plan.objective="A larger garden";
  await db.prepare(`CREATE TRIGGER suspend_owner AFTER UPDATE OF document ON projects
    BEGIN UPDATE organization_accounts SET enabled=0 WHERE organization='rudi'; END`).run();
  assert.equal((await edit(initial.revision,plan)).ok,false);
  assert.deepEqual(await read(),initial);
  assert.equal((await query("SELECT * FROM plan_activity")).length,0);
  assert.equal((await query("SELECT * FROM initiative_version_records")).length,0);
  await db.prepare("DROP TRIGGER suspend_owner").run();
  assert.equal((await edit(initial.revision,plan)).status,200);
  assert.equal((await query("SELECT * FROM initiative_version_records")).length,2);
});

test("a structural save captures the previous scope once, with no partial or duplicate checkpoints",async t=>{
  const {db,open,query}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  const {plan,read,post,edit}=await open("project",1);
  const list=async()=>(await (await post({action:"list",revision:(await read()).revision})).json()).menu;
  const submit=async()=>edit((await read()).revision,plan);
  plan.tasks[0].notes="New note";
  plan.tasks[0].status="Done";
  plan.tasks[1].end="2027-02-07";
  plan.sections=["Planning"];
  assert.equal((await submit()).status,200);
  assert.equal((await list()).head,0);
  plan.sections.push("Aftercare","Maintenance");
  plan.strategy="Try two sites";
  plan.target="Two community gardens";
  const base=await read();
  const attempts=await Promise.all([edit(base.revision,plan),edit(base.revision,plan)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const start=await list();
  assert.deepEqual(start.rows.map(r=>[r.number,r.current]),[[2,true],[1,false]]);
  const view=async(from,menu)=>(await (await post({action:"view",head:menu.head,revision:menu.stamp,from})).json());
  const original=await view(1,start);
  assert.deepEqual(original.snapshot.sections,["Planning"]);
  assert.equal(original.snapshot.tasks[0].notes,"New note");
  assert.equal(original.snapshot.tasks[0].status,"Done");
  const edited=await view(2,start);
  assert.equal(edited.snapshot.brief.strategy,plan.strategy);
  assert.ok(edited.changes.some(c=>c.area==="Sections"));
  plan.tasks[1].notes="A later note";
  assert.equal((await submit()).status,200);
  assert.equal((await list()).head,2);
  plan.sections=["Maintenance","Planning"];
  plan.tasks[1].notes="Changed in this save";
  assert.equal((await submit()).status,200);
  const third=await list();
  assert.equal(third.head,3);
  const info=await view(3,third);
  assert.equal(info.changes.find(c=>c.id==="soil").values[0].before,"A later note");
  plan.sections.reverse();
  assert.equal((await submit()).status,200);
  assert.equal((await list()).head,4);
  const last=await read();
  await db.prepare("CREATE TRIGGER forbid_snapshot BEFORE INSERT ON initiative_version_records BEGIN SELECT RAISE(ABORT,'fixture'); END").run();
  plan.objective="This fails";
  assert.equal((await submit()).ok,false);
  assert.deepEqual(await read(),last);
  await db.prepare("DROP TRIGGER forbid_snapshot").run();
  await db.prepare("CREATE TRIGGER stop_receipt BEFORE INSERT ON plan_activity WHEN NEW.event_key GLOB 'version:*' BEGIN SELECT RAISE(ABORT,'fixture'); END").run();
  assert.equal((await submit()).ok,false);
  assert.deepEqual(await read(),last);
  assert.equal((await query("SELECT number FROM initiative_version_records")).length,4);
});
