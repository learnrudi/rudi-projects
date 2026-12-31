import test from "node:test";
import assert from "node:assert/strict";
import {identityFixture} from "../identity-fixture.mjs";
import {registerManagement} from "../remote-mcp/workforce-management.mjs";

const scope={organization:"rudi"};
const request=()=>({requestId:crypto.randomUUID()});
const work=name=>({name,start:"2027-04-03"});

test("a cached Owner client can compare its fields to the active server without another tool",async t=>{
  const {client,route}=await identityFixture(t,true);
  const {sdk,read,call}=await client();
  const context=await read("workspace_context",scope);
  assert.equal(context.serverVersion,"0.9.57");
  assert.equal(context.serverVersion,sdk.getServerVersion().version);
  const fields=context.managementFields;
  const tools=new Map((await sdk.listTools()).tools.map(tool=>[tool.name,tool.inputSchema.properties]));
  for(const [name,signature] of Object.entries(fields)){
    const props=tools.get(name);
    assert.deepEqual(signature.fields??signature,Object.keys(props));
    for(const key of ["event","task","member","file","prerequisite","document","deliverable","link","prospect","sequence"])if(signature[key])
      assert.deepEqual(signature[key],Object.keys(props[key].properties));
  }
  assert.deepEqual(fields.outreach_move.stages,tools.get("outreach_move").stage.enum);
  assert.ok(fields.initiatives_analytics.includes("id"));
  for(const name of ["outreach_prospects","outreach_sequences","outreach_pipeline"])assert.ok(fields[name].includes("recordId"));
  assert.deepEqual(fields.tasks_save.kinds,tools.get("tasks_save").task.properties.kind.enum);
  assert.ok(fields.tasks_save.fields.includes("expectedVersion"));
  assert.ok(fields.initiatives_report.includes("detail"));
  assert.ok(fields.initiatives_section.includes("previous"));
  assert.ok(fields.initiatives_update.includes("sectionEdits"));
  assert.ok(fields.initiatives_propose_version.includes("reason"));
  assert.ok(fields.tasks_prerequisites.includes("taskId"));
  assert.deepEqual(fields.runs_update.actions,tools.get("runs_update").action.enum);
  assert.ok(fields.runs_update.actions.includes("promote"));
  assert.ok(fields.runs_read.includes("fileStep"));
  assert.deepEqual(fields.runs_update.file,["filename","base64"]);
  assert.ok(fields.business_units_list.includes("archived"));
  assert.ok(fields.initiatives_create.includes("supervisor"));
  assert.ok(fields.initiatives_update.includes("businessUnitAssignmentRevision"));
  assert.ok(fields.teams_member_save.fields.includes("profileId"));
  assert.ok(fields.teams_member_save.member.includes("supervisor"));
  assert.ok(fields.teams_inbox.includes("name"));
  for(const key of ["needs","parentId","assignee","comment","appendNote","kind","lead","sources","completedOn","review"])
    assert.ok(fields.tasks_save.task.includes(key));
  assert.equal((await read("workspace_context")).managementFields,undefined);
  const denied=await call("workspace_context",{organization:route.id});
  assert.ok(denied.isError);
  assert.doesNotMatch(JSON.stringify(denied),/managementFields/);
});

test("Owner discovery keeps Unicode label checks on the server",async t=>{
  const {client}=await identityFixture(t,true);
  const {sdk}=await client();
  for(const tool of (await sdk.listTools()).tools)
    assert.doesNotMatch(JSON.stringify(tool.inputSchema),/\\\\[pP]\{/,tool.name);

  const schemas=new Map();
  registerManagement((name,description,fields)=>schemas.set(name,fields));
  const {role,skills}=schemas.get("teams_recommend");
  assert.equal(role.parse("  Équipe ２  "),"Équipe ２");
  assert.deepEqual(skills.parse(["分析","C++","C#"]),["分析","C++","C#"]);
  for(const name of ["workforce_manage_preview","workforce_manage_apply"]){
    const {proposal}=schemas.get(name);
    const program={kind:"program",programId:"demo",name:"研究 & Démo",initiativeIds:[]};
    assert.deepEqual(proposal.parse(program),program);
    for(const invalid of [" ","#Bad","a/b","a\nb","a".repeat(81)]){
      assert.equal(role.safeParse(invalid).success,false);
      assert.equal(skills.safeParse([invalid]).success,false);
      assert.equal(proposal.safeParse({...program,name:invalid}).success,false);
    }
  }
});

test("two Owner clients manage a private initiative, supervision, assignments and dependencies",async t=>{
  const {client}=await identityFixture(t);
  const a=await client(),b=await client();
  const create={...scope,...request(),type:"project",month:"2027-04",name:"Example handoff",supervisor:"Robin"};
  assert.equal((await a.read("initiatives_create",{...create,preview:true})).preview,true);
  const project=await a.read("initiatives_create",create);
  const target={...scope,id:project.id};
  const read=()=>b.read("initiatives_read",target);
  const detail=async taskId=>(await a.read("tasks_list",{...target,taskId})).items[0];
  const input=async fields=>({...target,...request(),revision:(await read()).revision,...fields});
  const save=async (host,task)=>host.read("tasks_save",await input({task}));
  const inbox=async name=>(await b.read("teams_inbox",{...target,name})).items.map(t=>t.id);
  const edit=await input({objective:"Verify dependency handoff"});
  await b.read("initiatives_update",edit);
  assert.equal((await a.read("initiatives_read",target)).objective,edit.objective);
  assert.ok((await a.call("initiatives_update",{...edit,...request()})).isError);
  const member={type:"agent",name:"Reviewer",supervisor:"Taylor"};
  assert.ok((await a.call("teams_member_save",await input({member}))).isError);
  await a.read("teams_member_save",await input({member:{type:"human",name:"Taylor",role:"Lead"}}));
  await b.read("teams_member_save",await input({member}));
  await a.read("teams_member_save",await input({previous:member.name,member:{name:member.name,role:"Review"}}));
  const agent=(await b.read("teams_list",target)).items.find(row=>row.name===member.name);
  assert.equal(agent.role,"Review");
  assert.equal(agent.supervisor,"Taylor");
  const parent=await save(a,work("Release"));
  const parentId=parent.taskId;
  const one=await save(b,{...work("Prepare"),parentId,assignee:"Taylor"});
  const two=await save(a,{...work("Check"),parentId,assignee:"Reviewer"});
  const id=two.taskId,needs=[one.taskId];
  const change=await input({task:{id,needs,assignee:"Taylor, Reviewer"}});
  const preview=await b.read("tasks_save",{...change,preview:true});
  assert.deepEqual(preview.dependencies,{needs,waitingFor:needs,ready:false});
  assert.deepEqual((await detail(id)).needs,[]);
  assert.equal((await read()).revision,change.revision);
  const applied=await b.read("tasks_save",change);
  assert.equal((await a.read("tasks_save",change)).duplicate,true);
  assert.ok((await a.call("tasks_save",{...change,...request()})).isError);
  assert.deepEqual((await detail(id)).waitingFor,needs);
  assert.deepEqual(await inbox("Taylor"),[one.taskId,id]);
  assert.deepEqual(await inbox("Reviewer"),[id]);
  for(const task of [{id,status:"Done"},{id,status:"In progress"},{id:one.taskId,needs:[id]},
    {id:one.taskId,needs:[parentId]},{id,needs:["unknown"]},{id,needs:[...needs,...needs]}]){
    const result=await a.call("tasks_save",await input({task}));
    assert.ok(result.isError);
    assert.match(result.content[0].text,/waiting|cycle|distinct/i);
  }
  assert.equal((await read()).revision,applied.revision);
  await save(a,{id,needs:[],assignee:""});
  assert.deepEqual(await inbox("Reviewer"),[]);
  assert.equal((await detail(id)).ready,true);
  await save(b,{id,needs,assignee:"Reviewer",comment:"Ready for handoff"});
  await save(a,{id:one.taskId,status:"Done",appendNote:"Prepared"});
  assert.equal((await detail(id)).ready,true);
  assert.equal((await detail(parentId)).status,"In progress");
  await save(b,{id,status:"Done",appendNote:"Reviewed"});
  const result=await detail(id);
  assert.deepEqual(result.needs,needs);
  assert.equal(result.notes,"Reviewed");
  assert.equal(result.comments[0].text,"Ready for handoff");
  assert.equal((await detail(parentId)).status,"Done");
});
