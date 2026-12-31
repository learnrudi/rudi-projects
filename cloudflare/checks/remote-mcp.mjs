import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fixture,owner,viewer} from "../mcp-fixture.mjs";
import {synthetic} from "../remote-mcp/synthetic.mjs";
import {workspaceAction} from "../workspace.mjs";
import {holdKey} from "../recovery-gate.mjs";

test("pilot rejects wrong identities, audiences, origins, paths and oversized bodies",async t=>{
  const {token,send}=await fixture(t);
  for(const jwt of ["","bad",await token(owner,{aud:["web"]}),await token(owner,{iss:"https://elsewhere.example"}),
    await token(owner,{type:"service"})])assert.equal((await send(jwt)).status,401);
  assert.equal((await send(await token(viewer))).status,403);
  const jwt=await token();
  assert.equal((await send(jwt,{Origin:"https://untrusted.example"})).status,403);
  assert.equal((await send(jwt,{},"?workspace=other")).status,404);
  assert.equal((await send(jwt,{},""," ".repeat(33000))).status,413);
  const res=await send(jwt,{"MCP-Protocol-Version":"2025-11-25"});
  assert.equal(res.status,200);
  assert.match(res.headers.get("Cache-Control"),/no-store/);
  assert.match(await res.text(),/workspace_context/);
});

test("official MCP client connects, discovers eight read tools and uses synthetic sign-in mapping",async t=>{
  const {client}=await fixture(t);
  const {sdk,read,call}=await client(owner);
  const {tools}=await sdk.listTools();
  assert.equal(tools.length,8);
  assert.ok(tools.every(t=>t.annotations.readOnlyHint&&!t.annotations.openWorldHint));
  assert.equal((await read("workspace_context")).synthetic,true);
  const first=await read("projects_list",{limit:1});
  assert.equal(first.nextOffset,1);
  const {id}=first.items[0];
  const second=(await read("projects_list",{offset:first.nextOffset})).items[0];
  assert.equal((await read("projects_read",{id:second.id})).views.team,false);
  assert.equal((await call("projects_tasks",{id:second.id})).isError,true);
  assert.equal((await read("projects_tasks",{id,status:"Blocked"})).total,1);
  assert.equal((await read("projects_team",{id,type:"agent"})).items[0].name,"Iris");
  assert.equal((await read("projects_report",{id})).total,3);
  assert.equal((await read("workspace_my_work",{id,kind:"direct"})).total,1);
  assert.equal((await read("workspace_my_work",{id,kind:"supervised"})).total,2);
  assert.equal((await read("projects_documents",{id,taskId:"t1"})).total,1);
  for(const args of [{id,email:viewer},{id,limit:999},{id:"other"}])
    assert.equal((await call("projects_tasks",args)).isError,true);
});

test("parallel SDK reads preserve both permitted and hidden views",async t=>{
  const {client}=await fixture(t);
  const {read}=await client(owner);
  const {items:[{id},other]}=await read("projects_list");
  const requests=[
    ["projects_read",{id}],["projects_read",{id:other.id}],["projects_team",{id}],
    ["projects_tasks",{id,status:"Blocked"}],["workspace_my_work",{id,kind:"direct"}],
    ["workspace_my_work",{id,kind:"supervised"}],["projects_report",{id}],["projects_documents",{id}]
  ];
  const expected=[];
  for(const args of requests)expected.push(await read(...args));
  assert.equal(expected[0].views.schedule,true);
  assert.equal(expected[1].views.schedule,false);
  for(let batch=0;batch<3;batch++){
    const results=await Promise.all(requests.map(args=>read(...args)));
    assert.deepEqual(results,expected);
  }
});

test("hosted D1 reads respect live membership, hidden views, unlinked users and recovery",async t=>{
  const {mf,client}=await fixture(t,"hosted");
  const db=await mf.getD1Database("DB");
  for(const file of ["schema","manager"]){
    const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const original=JSON.parse((await synthetic.list(0,1)).rows[0].document);
  original.connections={sources:"owner-private"};
  original.team[0].context="hidden-context";
  original.tasks[0].notes="not-returned";
  original.library.items[0].url="https://hidden.example/";
  for(const [slug,partition] of [["active","rudi-online"],["original","rudi"],["different","elsewhere"],["off","rudi-online"]]){
    await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,?,?,?)",
      slug,partition,"rev",JSON.stringify(original),Number(slug!=="off"));
    await run("INSERT INTO members VALUES(?,?,?,1)",slug,viewer,"viewer");
  }
  await run("INSERT INTO project_tab_access VALUES('active',?,NULL,?,1,'test','today')",viewer,'["tasks","library"]');
  const {read,call}=await client(viewer);
  const list=await read("projects_list");
  assert.equal(list.items.length,1);
  const {id}=list.items[0];
  const deny=async name=>assert.equal((await call(name,{id})).isError,true);
  await deny("projects_team");
  await deny("workspace_my_work");
  assert.equal((await read("projects_read",{id})).objective,undefined);
  const tasks=await read("projects_tasks",{id});
  assert.equal(tasks.items[0].assignee,undefined);
  assert.doesNotMatch(JSON.stringify([tasks,await read("projects_documents",{id}),list]),/hidden|not-returned|owner-private/);
  await run("UPDATE project_tab_access SET tabs=?", '["team","gantt"]');
  assert.equal((await read("workspace_my_work",{id})).linked,false);
  await run("INSERT INTO project_signin_links VALUES('active',?,'Sam','link')",viewer);
  assert.equal((await read("workspace_my_work",{id,kind:"supervised"})).total,2);
  assert.doesNotMatch(JSON.stringify(await read("projects_team",{id})),/hidden-context/);
  await deny("projects_documents");
  await run("UPDATE project_tab_access SET tabs='[]'");
  assert.deepEqual((await read("projects_list")).items,[]);
  await deny("projects_read");
  await run("UPDATE project_tab_access SET tabs='[\"overview\"]'");
  await run("UPDATE members SET enabled=0 WHERE email=?",viewer);
  await deny("projects_read");
  assert.deepEqual((await read("projects_list")).items,[]);
  const bucket=await mf.getR2Bucket("FILES");
  await bucket.put(holdKey,"hold");
  await assert.rejects(call("projects_list"));
});

async function ownerFixture(t){
  const setup=await fixture(t,"owner");
  const db=await setup.mf.getD1Database("DB");
  for(const file of ["schema","workspace","activity","agent-activity","manager"]){
    const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  return {...setup,db,...await setup.client(owner)};
}
const firstPlan={name:"Sample social",type:"campaign",month:"2027-01",requestId:"new-social-01",supervisor:"Sam"};
test("owner MCP creates one private initiative, edits tasks, checks versions and records safe receipts",async t=>{
  const {db,sdk,call,read,send,token}=await ownerFixture(t);
  assert.equal((await send(await token(viewer))).status,403);
  assert.equal((await send(await token(owner,{aud:["web"]}))).status,401);
  assert.equal((await send(await token(),{Origin:"https://untrusted.example"})).status,403);
  const {tools}=await sdk.listTools();
  assert.equal(tools.length,58);
  const writes=["initiatives_create","initiatives_update","teams_member_save","tasks_save","initiatives_section","initiatives_propose_version","tasks_prerequisite","tasks_document","deliverables_save","initiatives_link","outreach_prospect","outreach_sequence","outreach_move","documents_save","workflows_save","runs_start","runs_update","workforce_apply","business_units_apply","directory_merge_apply","workforce_manage_apply","log_activity"];
  assert.deepEqual(tools.filter(x=>!x.annotations.readOnlyHint).map(x=>x.name),writes);
  assert.deepEqual((await read("workspace_context")).writes,writes);
  assert.ok(tools.find(x=>x.name==="teams_inbox").annotations.readOnlyHint);
  assert.match(tools.find(x=>x.name==="tasks_save").description,/reassign/);
  assert.equal((await read("workspace_context")).synthetic,false);
  assert.equal((await read("initiatives_create",{...firstPlan,preview:true})).preview,true);
  assert.equal((await read("initiatives_list")).items.length,0);
  const first=await read("initiatives_create",firstPlan);
  const {id,revision}=first;
  assert.equal((await read("initiatives_create",firstPlan)).duplicate,true);
  assert.ok((await call("initiatives_create",{...firstPlan,name:"Different"})).isError);
  assert.equal((await read("initiatives_list")).items.length,1);
  const original=await read("initiatives_read",{id});
  assert.equal(original.revision,revision);
  assert.deepEqual(original.capabilities,["deliverables"]);
  assert.equal((await read("teams_list",{id})).items.find(m=>m.type==="agent").supervisor,"Sam");
  const patch={id,revision,objective:"Test",capabilities:["deliverables","outreach"],requestId:"change-objective"};
  const next=await read("initiatives_update",patch);
  assert.ok((await call("initiatives_update",{...patch,requestId:"conflicting-revision"})).isError);
  assert.ok((await call("initiatives_update",{...patch,revision:next.revision,member:"new"})).isError);
  assert.deepEqual((await read("initiatives_read",{id})).capabilities,patch.capabilities);
  const task={name:"Write post",start:"2027-01-02",assignee:"Sam",notes:"private-contents"};
  const input={id,revision:next.revision,requestId:"add-task-001",task};
  assert.ok((await call("tasks_save",{...input,task:{...task,assignee:"Unknown"}})).isError);
  const made=await read("tasks_save",input);
  assert.ok(made.taskId);
  const edit={id,revision:made.revision,requestId:"edit-task-001",task:{id:made.taskId,status:"Blocked"}};
  const saved=await read("tasks_save",edit);
  assert.equal((await read("tasks_save",input)).taskId,made.taskId);
  const rows=await read("tasks_list",{id,status:"Blocked"});
  assert.equal(rows.revision,saved.revision);
  assert.equal(rows.total,1);
  assert.doesNotMatch(JSON.stringify(rows),/private-contents/);
  const detail=await read("tasks_list",{id,taskId:made.taskId});
  assert.equal(detail.revision,saved.revision);
  assert.equal(detail.items[0].notes,"private-contents");
  assert.deepEqual(detail.items[0].needs,[]);
  assert.equal((await read("initiatives_report",{id})).counts.Blocked,1);
  assert.equal((await read("documents_list",{id})).total,0);
  assert.equal((await read("workspace_my_work",{id})).linked,false);
  const events=(await db.prepare("SELECT details FROM plan_activity").all()).results;
  assert.equal(events.length,4);
  assert.doesNotMatch(JSON.stringify(events),/private-contents/);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM members WHERE role='owner'").first()).n,1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM edits").first()).n,3);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM workspace_invites").first()).n,0);
});

test("owner MCP enforces live tab access and separates owner status from content and replay",async t=>{
  const {db,call,read,mf,send,token}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const readOnly=async(visible,canChangeStatus=false)=>{
    const list=await read("initiatives_list");
    assert.equal(list.items.length,Number(visible));
    if(visible){
      assert.equal(list.items[0].writable,false);
      assert.equal((await read("initiatives_read",{id})).writable,false);
    }else assert.ok((await call("initiatives_read",{id})).isError);
    assert.ok((await call("teams_member_save",{id,revision,requestId:"test-member",member:{name:"Pat",type:"human"}})).isError);
    const status={id,revision,status:"Archived",requestId:"test-denied",preview:true};
    if(canChangeStatus)assert.equal((await read("initiatives_update",status)).preview,true);
    else assert.ok((await call("initiatives_update",status)).isError);
    assert.ok((await call("initiatives_update",{id,revision,name:"No",requestId:"deny-brief"})).isError);
    assert.ok((await call("initiatives_create",firstPlan)).isError);
  };
  await db.prepare("UPDATE members SET enabled=0").run();
  await readOnly(false);
  await db.prepare("UPDATE members SET role='viewer',enabled=1").run();
  await db.prepare("INSERT INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at) SELECT slug,?,'[]',1,'test','now' FROM projects").bind(owner).run();
  await readOnly(false);
  await db.prepare("UPDATE project_tab_access SET tabs='[\"team\"]'").run();
  await readOnly(true);
  const hidden=await read("initiatives_read",{id});
  assert.equal(hidden.status,null);
  for(const k of ["openTasks","domain","capabilities","objective","endDate"])assert.equal(hidden[k],undefined);
  for(const name of ["initiatives_report","tasks_list","documents_list","workspace_my_work"])
    assert.ok((await call(name,{id})).isError);
  assert.ok((await call("teams_inbox",{id,name:"Sam"})).isError);
  assert.deepEqual((await read("initiatives_list",{status:"Active"})).items,[]);
  await db.prepare("UPDATE members SET role='contributor'").run();
  await db.prepare("UPDATE project_tab_access SET tabs='[\"tasks\"]'").run();
  await readOnly(true);
  assert.equal((await read("initiatives_report",{id})).total,0);
  assert.ok((await call("teams_list",{id})).isError);
  await db.prepare("UPDATE members SET role='owner'").run();
  await db.prepare("INSERT INTO workspace_clients VALUES('fixture',?,'Test','test',1)").bind(owner).run();
  await db.prepare("INSERT INTO workspace_client_plans SELECT ?,slug,'fixture',1 FROM projects").bind(owner).run();
  await readOnly(true,true);
  await db.prepare("UPDATE projects SET active=0").run();
  await readOnly(false);
  await db.prepare("UPDATE projects SET active=1,client='another'").run();
  await readOnly(false);
  assert.equal((await db.prepare("SELECT revision FROM projects").first()).revision,revision);
  const bucket=await mf.getR2Bucket("FILES");
  await bucket.put(holdKey,crypto.randomUUID());
  const failure=await send(await token());
  assert.equal(failure.status,503);
  assert.match(failure.headers.get("X-Workspace-Reference"),/^[a-f0-9]{32}$/);
});

test("RUDI portfolio returns the same ten initiatives across pages, including originals and client labels",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const run=(sql,...params)=>db.prepare(sql).bind(...params).run();
  await run("INSERT INTO workspace_clients VALUES('fixture',?,'Test','test',1)",owner);
  for(let n=0;n<12;n++){
    const pilot=n<2||n===10,slug=pilot?"pilot-"+n:"w-"+String(n).padStart(64,"0");
    const plan={name:"Sample "+n,month:"2027-01",tasks:[{id:"t",name:"Check",status:n<4?"Done":"Planned"}],team:[]};
    await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,?, ?,1)",
      slug,n===11?"external":pilot?"rudi":"rudi-online","rev",JSON.stringify(plan));
    await run("INSERT INTO members VALUES(?,?,?,1)",slug,owner,n===10?"viewer":"owner");
    if(n===2)await run("INSERT INTO workspace_client_plans VALUES(?,?,'fixture',1)",owner,slug);
  }
  const collect=async status=>{
    let offset=0;
    const rows=[];
    do{
      const page=await read("initiatives_list",{offset,limit:3,status});
      rows.push(...page.items);
      offset=page.nextOffset;
    }while(offset!==null);
    return rows;
  };
  const env={DB:db,WORKSPACE_OWNER:owner,CLIENT:"rudi",TASK_MANAGER:"1",
    HOST:"rudi-projects.learnrudi.com",ACCESS_AUD:"pilot",WORKSPACE_AUD:"base"};
  const web=input=>workspaceAction(env,{email:owner,sub:"test"},input);
  const dashboard=async()=>(await web({action:"list",dashboard:true})).data.plans;
  const plans=await dashboard();
  const all=await collect("All");
  assert.deepEqual(all.map(p=>[p.id,p.name,p.status,p.openTasks,p.revision]),
    plans.map(p=>[p.planUuid,p.name,p.status,p.total-p.done,p.planRevision]));
  assert.deepEqual(all.map(p=>p.name).sort(),Array.from({length:10},(_,n)=>"Sample "+n));
  assert.equal(all.filter(p=>p.writable).length,7);
  assert.equal((await collect("Active")).length,6);
  assert.equal((await collect("Completed")).length,4);
  assert.ok((await call("initiatives_list",{status:"Done"})).isError);
  for(const {id,status,writable} of all.filter(p=>!p.writable)){
    assert.equal(writable,false);
    assert.equal((await read("initiatives_read",{id})).status,status);
    assert.equal((await read("initiatives_report",{id})).counts.Done,1);
    assert.equal((await read("tasks_list",{id})).total,1);
    const exact=await read("tasks_list",{id,taskId:"t"});
    assert.ok(!("notes" in exact.items[0])&&!("comments" in exact.items[0]));
    assert.ok((await call("initiatives_update",{id,revision:"rev",requestId:"deny-edit",name:"No"})).isError);
  }
  const {slug,planRevision,planUuid}=plans.find(p=>p.name==="Sample 2");
  assert.equal((await web({action:"setInitiativeStatus",slug,planRevision,status:"Paused"})).status,200);
  assert.equal((await collect("Paused"))[0].id,planUuid);
  const {id,revision}=all.find(p=>p.writable);
  await read("initiatives_update",{id,revision,status:"Archived",requestId:"cross-check"});
  const latest=await dashboard();
  assert.equal(latest.find(p=>p.planUuid===id).status,"Archived");
  assert.deepEqual((await collect("Current")).map(p=>p.id),latest.filter(p=>p.status!=="Archived").map(p=>p.planUuid));
});

test("MCP status follows tasks, respects overrides, preserves content and supports restore",async t=>{
  const {db,call,read}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const state=async()=>read("initiatives_read",{id});
  assert.equal((await state()).status,"Active");
  const created=await read("tasks_save",{id,revision,requestId:"make-task",task:{name:"Check",start:"2027-01-05",status:"Done"}});
  assert.equal((await state()).status,"Completed");
  const pause={id,revision:created.revision,requestId:"pause-plan",status:"Paused"};
  assert.ok((await call("initiatives_update",{...pause,name:"Do not change"})).isError);
  assert.ok((await call("initiatives_update",{...pause,status:"Active"})).isError);
  assert.ok((await read("initiatives_update",{...pause,preview:true})).preview);
  assert.equal((await state()).status,"Completed");
  const paused=await read("initiatives_update",pause);
  assert.equal((await read("initiatives_update",pause)).duplicate,true);
  const task={id:created.taskId,status:"Planned"};
  const updated=await read("tasks_save",{id,revision:paused.revision,requestId:"open-task",task});
  assert.equal((await state()).status,"Paused");
  assert.equal((await read("initiatives_list",{status:"Paused"})).items.length,1);
  const archive={...pause,requestId:"archive-plan",status:"Archived"};
  assert.ok((await call("initiatives_update",archive)).isError);
  const before=await db.prepare("SELECT document FROM projects").first();
  const archived=await read("initiatives_update",{...archive,revision:updated.revision});
  assert.equal((await read("initiatives_list")).items.length,0);
  for(const status of ["Archived","All"])assert.equal((await read("initiatives_list",{status})).items[0].status,"Archived");
  assert.equal((await read("initiatives_report",{id})).status,"Archived");
  await read("initiatives_update",{id,revision:archived.revision,requestId:"restore-plan",status:"Automatic"});
  assert.equal((await state()).status,"Active");
  assert.deepEqual(await db.prepare("SELECT document FROM projects").first(),before);
});

test("owner MCP retains Library digests and unrelated fields, rejects failed receipts and stale concurrent writes",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",{...firstPlan,type:"operation"});
  assert.equal((await read("initiatives_read",{id})).type,"operation");
  const library={items:[{id:"demo",filename:"sample.txt",title:"Sample",digest:"a".repeat(64)}]};
  const stored=async()=>JSON.parse((await db.prepare("SELECT document FROM projects").first()).document);
  await db.prepare("UPDATE projects SET document=?").bind(JSON.stringify({...await stored(),library,future:"keep",connections:{sources:"secret-label"}})).run();
  const add={id,revision,requestId:"first-item",task:{name:"Verify",start:"2027-01-05"}};
  const races=await Promise.all([call("tasks_save",add),call("initiatives_update",{id,revision,requestId:"second-change",name:"Updated"})]);
  assert.equal(races.filter(r=>!r.isError).length,1);
  const current=await read("initiatives_read",{id});
  assert.doesNotMatch(JSON.stringify(current),/secret-label|digest|future/);
  const next=await read("tasks_save",{...add,revision:current.revision,requestId:"second-item"});
  assert.deepEqual((await stored()).library,library);
  assert.equal((await stored()).future,"keep");
  await db.prepare("CREATE TRIGGER abort_mcp BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test abort'); END").run();
  assert.ok((await call("initiatives_update",{id,revision:next.revision,requestId:"unlogged-change",objective:"Fail"})).isError);
  assert.equal((await read("initiatives_read",{id})).revision,next.revision);
});

test("owner Team edits protect sign-ins, private fields, hidden records and pending managers",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",{...firstPlan,supervisor:undefined});
  const stored=async()=>JSON.parse((await db.prepare("SELECT document FROM projects").first()).document);
  const original=await stored();
  const human={id,revision,requestId:"create-person",member:{name:"Pat",type:"human"}};
  const save="teams_member_save";
  assert.equal((await read(save,{...human,preview:true})).memberName,"Pat");
  assert.deepEqual(await stored(),original);
  const first=await read(save,human);
  assert.notEqual(first.revision,revision);
  assert.ok((await read(save,human)).duplicate);
  assert.ok((await call(save,{...human,requestId:"stale-patch"})).isError);
  assert.ok((await call(save,{...human,member:{name:"Other",type:"human"}})).isError);
  const before=await stored();
  const [manager,pat]=before.team;
  assert.deepEqual(manager,original.team[0]);
  pat.access={role:"owner",tabs:{team:"edit"}};
  pat.future="unpublished";
  manager.context=manager.permissions=manager.connectors="private-note";
  before.prospects=[{id:"hidden",name:"Protected",company:"Private",stage:"Qualified",owner:"Pat"}];
  await db.prepare("UPDATE projects SET document=?").bind(JSON.stringify(before)).run();
  await db.prepare("INSERT INTO project_signin_links SELECT slug,?,'Pat','existing' FROM projects").bind(owner).run();
  const patch={id,revision:first.revision,requestId:"change-person",previous:"Pat"};
  for(const member of [{name:"New"},{name:"Pat",type:"agent",supervisor:"Pat"},{name:"Pat",access:{}},
    {name:"Pat",skills:"test"},{name:"Pat",supervisor:"Pat"},{name:"Pat",email:owner},{name:"Pat"}])
    assert.ok((await call(save,{...patch,member})).isError);
  for(const member of [{name:"pat",type:"human"},{name:"A,B",type:"human"},{name:"No type"},
    {name:"AI",type:"agent"},{name:"AI",type:"agent",supervisor:manager.name},
    {name:"AI",type:"agent",supervisor:"Pat",permissions:"test"}])
    assert.ok((await call(save,{...patch,previous:undefined,member})).isError);
  const task={name:"Pending",start:"2027-01-01",assignee:manager.name};
  assert.ok((await call("tasks_save",{id,revision:first.revision,requestId:"no-agent",task})).isError);
  assert.deepEqual(await stored(),before);
  const updated=await read(save,{...patch,member:{name:"Pat",role:"Reviewer"}});
  pat.role="Reviewer";
  assert.deepEqual(await stored(),before);
  const managerEdit={id,revision:updated.revision,requestId:"set-manager",previous:manager.name,
    member:{name:manager.name,supervisor:"Pat",teamGroup:"Planning"}};
  await read(save,managerEdit);
  assert.equal((await stored()).team[0].context,"private-note");
  assert.equal((await db.prepare("SELECT link_id FROM project_signin_links").first()).link_id,"existing");
  const visible=[await read("teams_list",{id}),await read("teams_inbox",{id,name:manager.name}),
    (await db.prepare("SELECT details FROM plan_activity").all()).results];
  assert.doesNotMatch(JSON.stringify(visible),/private-note|unpublished|access|Protected|permissions|connectors/);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM members").first()).n,1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM workspace_invites").first()).n,0);
});

test("owner profile saves fail closed on dangling sign-ins and failed activity receipts",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const args={id,revision,requestId:"safe-profile",member:{name:"Pat",type:"human"}};
  await db.prepare("INSERT INTO project_signin_links SELECT slug,?,'Pat','dangling' FROM projects").bind(owner).run();
  assert.ok((await call("teams_member_save",args)).isError);
  assert.equal((await db.prepare("SELECT link_id FROM project_signin_links").first()).link_id,"dangling");
  await db.prepare("UPDATE project_signin_links SET member='Sam'").run();
  await db.prepare("CREATE TRIGGER reject_profile BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test abort'); END").run();
  assert.ok((await call("teams_member_save",args)).isError);
  const result=await read("teams_list",{id});
  assert.equal(result.revision,revision);
  assert.ok(!result.items.some(m=>m.name==="Pat"));
  assert.equal((await db.prepare("SELECT count(*) AS n FROM plan_activity").first()).n,1);
});

test("owner inbox follows shared assignments, reassignment, clearing and completion across clients",async t=>{
  const {db,read,call,client}=await ownerFixture(t);
  const other=await client(owner);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const member={type:"agent",name:"Iris",supervisor:"Sam",skills:"Review"};
  const added=await read("teams_member_save",{id,revision,member,requestId:"create-agent"});
  const edited=await other.read("teams_member_save",{id,revision:added.revision,previous:"Iris",
    member:{name:"Iris",role:"Editor"},requestId:"edit-agent"});
  const inbox=(name,options)=>other.read("teams_inbox",{id,name,...options});
  assert.equal((await inbox("Iris")).member.skills,"Review");
  assert.equal((await inbox("Iris")).revision,edited.revision);
  for(const args of [{name:"iris"},{name:"Unknown"},{name:"Iris",limit:26},{name:"Iris",email:owner}])
    assert.ok((await call("teams_inbox",{id,...args})).isError);
  assert.equal((await inbox("Sam")).total,0);
  await db.prepare("INSERT INTO project_signin_links SELECT slug,?,'Sam','original' FROM projects").bind(owner).run();
  const draft={name:"Review",start:"2027-01-02",notes:"private-note"};
  const create={id,revision:edited.revision,requestId:"assign-human",task:{...draft,assignee:"Sam"}};
  for(const assignee of ["Sam, Sam","Sam,","Sam, unknown","iris"])
    assert.ok((await call("tasks_save",{...create,task:{...draft,assignee}})).isError);
  const first=await read("tasks_save",create);
  const taskId=first.taskId;
  assert.equal((await inbox("Sam")).items[0].id,taskId);
  const patch={id,revision:first.revision,requestId:"share-task",task:{id:taskId,assignee:"Sam, Iris"}};
  assert.equal((await read("tasks_save",{...patch,preview:true})).assignee,"Sam, Iris");
  assert.equal((await inbox("Iris")).total,0);
  const shared=await read("tasks_save",patch);
  assert.equal((await inbox("Iris")).items[0].id,taskId);
  assert.equal((await inbox("Sam")).items[0].id,taskId);
  const second=await read("tasks_save",{id,revision:shared.revision,requestId:"agent-task",task:{...draft,assignee:"Iris"}});
  const page=await inbox("Iris",{limit:1,offset:1});
  assert.equal(page.total,2);
  assert.equal(page.items[0].id,second.taskId);
  assert.doesNotMatch(JSON.stringify(page),/private-note/);
  const reassigned=await read("tasks_save",{id,revision:second.revision,requestId:"reassign-task",task:{id:taskId,assignee:"Iris"}});
  assert.equal((await inbox("Sam")).total,0);
  assert.equal((await read("workspace_my_work",{id,kind:"supervised"})).total,2);
  const cleared=await read("tasks_save",{id,revision:reassigned.revision,requestId:"clear-task",task:{id:taskId,assignee:""}});
  assert.equal((await inbox("Iris")).total,1);
  const done=await read("tasks_save",{id,revision:cleared.revision,requestId:"complete-task",task:{id:second.taskId,status:"Done"}});
  const final=await inbox("Iris");
  assert.equal(final.revision,done.revision);
  assert.equal(final.items[0].status,"Done");
  assert.equal((await read("tasks_save",patch)).appliedRevision,shared.revision);
  assert.equal((await inbox("Iris")).revision,done.revision);
});

test("owner detail is scoped by ID, revision and schedule and preserves earlier evidence",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const make=await read("tasks_save",{id,revision,requestId:"create-work",task:{
    name:"Review",start:"2027-01-02",notes:"keep".repeat(500)}});
  const taskId=make.taskId;
  const plan=JSON.parse(await db.prepare("SELECT document FROM projects").first("document"));
  const work=plan.tasks.find(row=>row.id===taskId);
  work.comments=Array.from({length:6},(_,i)=>({at:"2027-01-01T00:00:00Z",text:"entry "+i,private:"hidden"}));
  plan.tasks.push({...work,id:"earlier",notes:"other secret",comments:[],name:"Earlier"});
  work.needs=["earlier"];
  await db.prepare("UPDATE projects SET document=?").bind(JSON.stringify(plan)).run();
  const list=await read("tasks_list",{id,query:"Review"});
  assert.doesNotMatch(JSON.stringify(list),/entry |keep|secret|hidden/);
  assert.deepEqual(list.items[0].waitingFor,["earlier"]);
  assert.equal(list.items[0].ready,false);
  const before=await read("tasks_list",{id,taskId});
  assert.doesNotMatch(JSON.stringify(before),/other secret|hidden/);
  assert.equal(before.items[0].notes,work.notes);
  assert.equal(before.items[0].commentCount,6);
  assert.equal(before.items[0].comments.length,5);
  const page=await read("tasks_list",{id,taskId,commentOffset:before.items[0].nextCommentOffset});
  assert.equal(page.items[0].comments[0].text,"entry 0");
  assert.equal(page.items[0].nextCommentOffset,null);
  assert.equal((await read("tasks_list",{id,taskId:"missing"})).total,0);
  assert.equal((await read("tasks_list",{id,taskId,status:"Done"})).total,0);
  const append={id,revision:before.revision,requestId:"append-note",task:{id:taskId,appendNote:"Verified check"}};
  assert.ok((await call("tasks_save",{...append,task:{...append.task,status:"Done"}})).isError);
  assert.ok((await call("tasks_save",{...append,task:{...append.task,notes:"replace"}})).isError);
  const saved=await read("tasks_save",append);
  assert.ok((await read("tasks_save",append)).duplicate);
  assert.ok((await call("tasks_save",{...append,requestId:"stale-update"})).isError);
  const after=await read("tasks_list",{id,taskId});
  assert.equal(after.revision,saved.revision);
  assert.equal(after.items[0].notes,work.notes);
  assert.equal(after.items[0].commentCount,7);
  assert.equal(after.items[0].comments.at(-1).text,"Verified check");
  const patch={id,revision:saved.revision,requestId:"short-note",task:{id:"earlier",appendNote:"Done check",status:"Done"}};
  const done=await read("tasks_save",patch);
  const previous=await read("tasks_list",{id,taskId:"earlier"});
  assert.equal(previous.items[0].notes,"other secret\nDone check");
  const released=await read("tasks_list",{id,taskId});
  assert.equal(released.revision,done.revision);
  assert.equal(released.items[0].ready,true);
  assert.deepEqual(released.items[0].waitingFor,[]);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.ok((await call("tasks_list",{id,taskId})).isError);
});

test("Operation owner MCP isolates five runs, protects decisions and writes private results",async t=>{
  const {db,mf,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",{...firstPlan,type:"operation"});
  const base={organization:"rudi",id};
  const edit={...base,revision};
  const requestId=()=>crypto.randomUUID();
  const context=await read("operations_context",base);
  assert.equal(context.manager,"Operations Manager");
  const member={name:"Research",type:"agent",supervisor:"Sam",skills:"lookup",responsibilities:"Check source records"};
  const staffed=await read("teams_member_save",{...edit,requestId:requestId(),member});
  edit.revision=staffed.revision;
  const team=(await read("operations_context",base)).team;
  assert.equal(team.find(person=>person.name===member.name).responsibilities,member.responsibilities);
  assert.doesNotMatch(JSON.stringify(team),/permissions|context|connectors/);
  const task={key:"triage",assignee:member.name,name:"Triage",output:"Review notes",instruction:"Check inputs"};
  const workflow={name:"Assess",inputLabel:"Reference",trigger:"Request",steps:[task,
    {key:"review",kind:"decision",assignee:"Sam",name:"Review",instruction:"Decide",output:"Outcome",needs:["triage"]}]};
  const save={...edit,requestId:requestId(),workflow};
  await read("workflows_save",{...save,preview:true});
  assert.equal((await read("workflows_list",base)).total,0);
  const workflowId=(await read("workflows_save",save)).workflow.id;
  assert.equal((await read("workflows_save",save)).duplicate,true);
  const routes=()=>read("operations_discover",{organization:"rudi"});
  assert.deepEqual((await routes()).items,[{id,name:firstPlan.name,workflowId,version:1,workflow:"Assess",trigger:"Request",inputLabel:"Reference"}]);
  assert.ok((await call("operations_discover",{})).isError);
  assert.ok((await call("operations_discover",{organization:crypto.randomUUID()})).isError);
  const inputs=Array.from({length:5},(_,i)=>({...edit,workflowId,input:"Sample "+i,version:1,requestId:requestId()}));
  const runs=await Promise.all(inputs.map(args=>read("runs_start",args)));
  const runId=runs[0].run.id;
  assert.equal(new Set(runs.map(r=>r.run.id)).size,5);
  assert.equal((await read("runs_start",inputs[0])).recordId,runId);
  assert.ok((await call("runs_start",{...inputs[0],input:"changed"})).isError);
  assert.equal((await read("runs_list",base)).total,5);
  const claim={...edit,action:"claim",stepKey:"triage",version:1,runId};
  const race=await Promise.all([1,2].map(()=>call("runs_update",{...claim,requestId:requestId()})));
  assert.equal(race.filter(r=>!r.isError).length,1);
  const current=()=>read("runs_read",{...base,runId});
  const token=(await current()).run.steps[0].claim;
  const submit={...claim,action:"submit",claim:token,version:2,result:"Private result",requestId:requestId()};
  await read("runs_update",submit);
  const group=(await read("operations_work",{...base,runId})).items[0];
  assert.equal(group.id,runId);
  assert.deepEqual(group.tasks.map(row=>row.status),["Done","Needs review"]);
  assert.equal(group.documents[0].taskId,group.tasks[0].id);
  assert.equal(group.deliverables[0].available,true);
  assert.equal(group.deliverables[1].available,false);
  assert.equal(group.tasks[1].needs[0],group.tasks[0].id);
  assert.doesNotMatch(JSON.stringify(group),/Private result|Sample 1|claim/);
  const found=(await current()).run;
  assert.equal(found.status,"Needs review");
  assert.equal(found.steps[0].result,submit.result);
  assert.equal((await (await mf.getR2Bucket("FILES")).list()).objects.length,1);
  assert.ok((await call("runs_update",{...submit,stepKey:"review",action:"review",version:3,requestId:requestId()})).isError);
  assert.equal((await read("runs_read",{...base,runId:runs[1].run.id})).run.status,"Ready");
  const paused=await read("initiatives_update",{...edit,status:"Paused",requestId:requestId()});
  assert.equal((await current()).operationStatus,"Paused");
  assert.equal((await routes()).total,0);
  assert.ok((await call("runs_start",{...inputs[0],revision:paused.revision,requestId:requestId()})).isError);
  const resumed=await read("initiatives_update",{...base,status:"Automatic",revision:paused.revision,requestId:requestId()});
  assert.equal((await current()).operationStatus,"Active");
  const stale={...inputs[0],requestId:requestId()};
  assert.ok((await call("runs_start",stale)).isError);
  assert.equal((await current()).revision,resumed.revision);
  assert.ok((await call("runs_list",{id})).isError);
  assert.ok((await call("runs_list",{id,organization:crypto.randomUUID()})).isError);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await routes()).total,0);
  assert.ok((await call("operations_work",{...base,runId})).isError);
  assert.ok((await call("runs_read",{...base,runId})).isError);
  assert.ok((await call("runs_update",submit)).isError);
});

test("required artifacts, independent Gantt dates, explicit reads and private promotion",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",{...firstPlan,type:"operation"});
  const base={organization:"rudi",id};
  const edit=()=>({...base,revision,requestId:crypto.randomUUID()});
  const step={key:"work",name:"Build",assignee:"Operations Manager",output:"Data",instruction:"Prepare",format:"csv",days:3};
  const workflow={name:"Intake",inputLabel:"Key",trigger:"New item",steps:[step,{...step,key:"review",needs:["work"],format:"text"}]};
  const wf=(await read("workflows_save",{...edit(),workflow})).workflow;
  const runId=(await read("runs_start",{...edit(),workflowId:wf.id,version:1,input:"Ticket 1"})).run.id;
  const act=(action,version,stepKey)=>({...edit(),runId,action,version,stepKey});
  const claim=(await read("runs_update",act("claim",1,"work"))).run.steps[0].claim;
  const submit={...act("submit",2,"work"),claim,result:"Summary"};
  assert.ok((await call("runs_update",submit)).isError);
  const file={filename:"output.csv",base64:btoa("a,b\n".repeat(9000))};
  const saved=await read("runs_update",{...submit,file});
  assert.equal(saved.run.steps[0].file.size,36000);
  assert.ok(!JSON.stringify(saved).includes(file.base64));
  assert.ok((await read("runs_update",{...submit,file})).duplicate);
  const work=(await read("operations_work",{...base,runId})).items[0];
  assert.equal(work.documents[0].filename,"output.csv");
  assert.equal(Date.parse(work.tasks[1].start)-Date.parse(work.tasks[0].start),3*86400000);
  assert.equal((await read("runs_read",{...base,runId,fileStep:"work"})).file.base64,file.base64);
  const promote={...act("promote",3),projectName:"Follow up"};
  assert.ok((await call("runs_update",promote)).isError);
  const second=(await read("runs_update",act("claim",3,"review"))).run.steps[1].claim;
  await read("runs_update",{...act("submit",4,"review"),claim:second,result:"Ready"});
  promote.version=5;
  assert.equal((await read("runs_update",{...promote,preview:true})).preview,true);
  const result=await read("runs_update",promote);
  assert.ok((await read("runs_update",promote)).duplicate);
  assert.ok((await call("runs_update",{...promote,version:6,requestId:crypto.randomUUID()})).isError);
  const row=await db.prepare("SELECT document FROM projects WHERE slug=?").bind(result.run.project.slug).first();
  const created=JSON.parse(row.document);
  assert.equal(created.type,"project");
  assert.equal(created.library.taskLinks.length,2);
  assert.equal(created.tasks[0].status,"Done");
  assert.equal(created.library.items[0].storedBytes,36000);
  assert.equal(created.library.items[0].digest,saved.run.steps[0].file.digest);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.ok((await call("runs_read",{...base,runId,fileStep:"work"})).isError);
});
