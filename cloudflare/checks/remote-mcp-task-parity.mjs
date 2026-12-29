import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {identityFixture} from "../identity-fixture.mjs";
import {owner} from "../mcp-fixture.mjs";

const scope={organization:"rudi"};
const request=()=>({requestId:crypto.randomUUID()});
const task=(name,fields={})=>({name,start:"2027-04-03",...fields});

async function setup(t){
  const {db,client,route}=await identityFixture(t,true);
  const a=await client(),b=await client();
  async function project(name,type="project"){
    const {id}=await a.read("initiatives_create",{...scope,...request(),name,type,month:"2027-04",supervisor:"Ari"});
    const target={...scope,id};
    const read=(tool,input={})=>b.read(tool,{...target,...input});
    const brief=()=>read("initiatives_read");
    const args=async input=>({...target,...request(),revision:(await brief()).revision,...input});
    const write=async(tool,input)=>a.read(tool,await args(input));
    const reject=async(tool,input)=>assert.ok((await a.call(tool,await args(input))).isError);
    const save=input=>write("tasks_save",{task:input});
    const detail=async taskId=>(await read("tasks_list",{taskId})).items[0];
    return {id,target,read,brief,args,write,reject,save,detail};
  }
  return {db,a,b,route,project};
}

test("sections preserve storage, task kinds round trip, edits calculate both parents and details stay scoped",async t=>{
  const {project,a,b,db,route}=await setup(t);
  const p=await project("Design","operation");
  const section=await p.args({name:"Draft"});
  assert.ok((await a.read("initiatives_section",{...section,preview:true})).sections.includes("Draft"));
  assert.equal((await p.brief()).revision,section.revision);
  await a.read("initiatives_section",section);
  assert.ok((await b.read("initiatives_section",section)).duplicate);
  await p.reject("initiatives_section",{name:"draft"});
  const first=(await p.save(task("First",{group:"Draft"}))).taskId;
  const second=(await p.save(task("Second",{group:"Build"}))).taskId;
  const child=(await p.save(task("Scope",{parentId:first,kind:"estimate",lead:"Planner",sources:"Intake"}))).taskId;
  assert.equal((await p.detail(child)).sources,"Intake");
  assert.equal((await p.detail(child)).lead,"Planner");
  await p.save({id:child,status:"Done",review:"correct",completedOn:"2027-04-04"});
  assert.equal((await p.detail(first)).status,"Done");
  await p.save({id:child,parentId:second});
  assert.equal((await p.detail(first)).status,"Planned");
  assert.equal((await p.detail(second)).status,"Done");
  const row=await p.detail(child);
  assert.equal(row.group,"Build");
  assert.equal(row.kind,"estimate");
  assert.equal(row.review,"correct");
  assert.equal(row.completedOn,"2027-04-04");
  await p.save({id:child,parentId:"",status:"Planned",sources:""});
  const detached=await p.detail(child);
  for(const k of ["parentId","review","completedOn","sources"])assert.equal(detached[k],undefined);
  assert.equal((await p.detail(second)).status,"Planned");
  await p.reject("tasks_save",{task:{id:child,review:"error"}});
  const gate=(await p.save(task("Gate",{kind:"milestone",group:"Draft",notes:"private note"}))).taskId;
  assert.equal((await p.detail(gate)).kind,"decision");
  await p.reject("tasks_save",{task:task("Long",{kind:"milestone",end:"2027-04-05"})});
  await p.reject("tasks_save",{task:task("Bad",{parentId:gate})});
  await p.save(task("Meet",{kind:"meeting",group:"Draft"}));
  const library={folders:[],items:[{id:"item",title:"Draft",section:"Draft",digest:"preserved",future:123}]};
  await db.prepare("UPDATE projects SET document=json_set(document,'$.library',json(?))").bind(JSON.stringify(library)).run();
  await p.write("initiatives_section",{previous:"Draft",name:"Review"});
  assert.equal((await p.detail(gate)).group,"Review");
  assert.ok((await p.brief()).sections.includes("Review"));
  const after=JSON.parse(await db.prepare("SELECT document FROM projects").first("document"));
  assert.deepEqual(after.library.items[0],{...library.items[0],section:"Review"});
  const report=await p.read("initiatives_report",{detail:true});
  assert.ok(report.attention.decisions.includes(gate));
  assert.equal(report.tasks.length,report.total);
  assert.doesNotMatch(JSON.stringify(report),/private note|preserved/);
  assert.equal((await p.read("initiatives_report")).tasks,undefined);
  assert.ok((await a.call("initiatives_section",{...section,organization:route.id})).isError);
  await db.prepare("UPDATE members SET role='viewer'").run();
  assert.ok((await a.call("initiatives_report",{...p.target,detail:true})).isError);
  assert.ok((await a.call("initiatives_section",section)).isError);
});

test("cross-initiative edges, readbacks, stale and repeated writes, transitive cycles and access loss",async t=>{
  const {project,a,b,db}=await setup(t);
  const x=await project("Alpha"),y=await project("Beta"),z=await project("Gamma");
  const parent=(await x.save(task("Parent"))).taskId;
  const child=(await x.save(task("Child",{parentId:parent,assignee:"Ari"}))).taskId;
  const source=(await y.save(task("Milestone",{kind:"decision"}))).taskId;
  const third=(await z.save(task("Other"))).taskId;
  const edge=(taskId,project,task)=>({taskId,prerequisite:{project,task}});
  const link=edge(parent,y.id,source);
  const input=await x.args(link);
  const preview=await a.read("tasks_prerequisite",{...input,preview:true});
  assert.equal(preview.dependencies.ready,false);
  assert.equal(preview.dependencies.prerequisites[0].project,y.id);
  assert.equal((await x.brief()).revision,input.revision);
  const saved=await a.read("tasks_prerequisite",input);
  assert.equal((await b.read("tasks_prerequisite",input)).appliedRevision,saved.revision);
  assert.ok((await b.call("tasks_prerequisite",{...input,...request()})).isError);
  assert.ok((await x.write("tasks_prerequisite",link)).unchanged);
  assert.equal((await x.detail(child)).ready,false);
  assert.equal((await x.detail(child)).prerequisites[0].project,y.id);
  assert.equal((await x.read("teams_inbox",{name:"Ari"})).items[0].ready,false);
  assert.equal((await x.read("tasks_prerequisites",{taskId:child})).tasks[0].prerequisites[0].inherited,true);
  assert.equal((await y.read("tasks_prerequisites",{taskId:source})).dependents[0].project,x.id);
  await x.reject("tasks_save",{task:{id:child,status:"Done"}});
  await y.write("tasks_prerequisite",edge(source,z.id,third));
  await z.reject("tasks_prerequisite",edge(third,x.id,child));
  await z.reject("tasks_prerequisite",edge(third,z.id,third));
  await z.reject("tasks_prerequisite",edge(third,x.id,"missing"));
  await z.save({id:third,status:"Done"});
  await y.save({id:source,status:"Done"});
  assert.ok((await x.detail(child)).ready);
  await x.write("tasks_prerequisite",{...link,operation:"remove"});
  assert.equal((await y.read("tasks_prerequisites")).dependents.length,0);
  await x.write("tasks_prerequisite",link);
  await db.prepare("UPDATE members SET enabled=0 WHERE email=? AND project=(SELECT project FROM plan_ids WHERE plan_uuid=?)").bind(owner,y.id).run();
  const hidden=await x.read("tasks_prerequisites");
  assert.deepEqual(hidden.tasks[0].prerequisites,[{state:"Unavailable",met:false}]);
  assert.ok(!JSON.stringify(hidden).includes(y.id));
  await x.reject("tasks_prerequisite",link);
  await x.write("tasks_prerequisite",{taskId:parent,operation:"remove-unavailable"});
  assert.equal((await x.read("tasks_prerequisites")).tasks.length,0);
});

test("workforce setup normalizes milestone aliases and accepts estimates without permitting multi-day milestones",async t=>{
  const {a,b,db}=await setup(t);
  for(const sql of readFileSync(new URL("../directory.sql",import.meta.url),"utf8").trim().split(/;\n\n/))await db.prepare(sql).run();
  const spec={type:"project",name:"Sample",key:"sample",month:"2027-04",supervisor:"lead",
    tasks:["milestone","decision","estimate","meeting"].map(kind=>({...task(kind),key:kind,kind}))};
  const proposal={selected:["sample"],initiatives:[spec],profiles:[{key:"lead",type:"human",name:"Lead"}]};
  const input={...scope,proposal};
  spec.tasks[0].end="2027-04-09";
  assert.ok((await a.call("workforce_preview",input)).isError);
  delete spec.tasks[0].end;
  const {reviewVersion}=await a.read("workforce_preview",input);
  await a.read("workforce_apply",{...input,reviewVersion,...request()});
  const {id}=(await b.read("initiatives_list",scope)).items[0];
  const {items}=await b.read("tasks_list",{...scope,id});
  assert.deepEqual(items.map(t=>t.kind),["decision","decision","estimate","meeting"]);
});
