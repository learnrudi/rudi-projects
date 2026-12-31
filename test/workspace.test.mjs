import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync,renameSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {workspace} from "../src/workspace.mjs";

import {execute as runTool} from "../src/mcp.mjs";
test("sections persist without tasks and subtask links survive edits, moves and a fresh read",t=>{
  const root=mkdtempSync(join(tmpdir(),"project-sections-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const run=workspace(root),id="hierarchy";
  let current=run("create",{id,name:"Release",month:"2028-01",type:"project"});
  const save=(action,fields)=>current=runTool(run,action,{id,revision:current.revision,...fields});
  const task=fields=>save("task",{task:fields});
  task({name:"Build",group:"Delivery",start:"2028-01-10"});
  const parentId=current.plan.tasks[0].id;
  const original=current.plan;
  const old=current.revision;
  save("section",{name:"Review"});
  assert.deepEqual(run("read",{id}).plan.sections,["Delivery","Review"]);
  assert.throws(()=>run("section",{id,revision:old,name:"Stale"}),/changed/);
  assert.throws(()=>save("section",{name:"  review "}),/already exists/);
  assert.throws(()=>save("section",{name:"  "}),/section/);
  task({name:"Test",start:"2028-01-11",parentId,status:"In progress"});
  const child=current.plan.tasks[1];
  assert.equal(child.group,"Delivery");
  assert.equal(child.parentId,parentId);
  assert.deepEqual(child.needs,[]);
  assert.throws(()=>task({id:child.id,needs:[parentId]}),/cycle/);
  assert.deepEqual(run("read",{id}).plan.tasks[1].needs,[]);
  assert.throws(()=>task({id:child.id,parentId:child.id}),/parent/);
  assert.throws(()=>task({id:child.id,parentId:"unknown"}),/parent/);
  assert.throws(()=>task({name:"Nested",start:"2028-01-12",parentId:child.id}),/parent/);
  assert.throws(()=>task({id:child.id,group:"Review"}),/same section/);
  assert.throws(()=>task({id:parentId,kind:"decision"}),/parent/);
  task({id:parentId,group:"Review"});
  assert.deepEqual(current.plan.tasks.map(t=>t.group),["Review","Review"]);
  assert.deepEqual(current.plan.sections,["Delivery","Review"]);
  save("section",{previous:"Review",name:"QA"});
  task({id:child.id,status:"Done"});
  assert.equal(current.plan.tasks[1].parentId,parentId);
  assert.equal(current.plan.tasks[1].group,"QA");
  assert.equal(current.plan.tasks[0].status,"Done");
  assert.equal(run("analytics",{id}).tasks.Done,2);
  const file=join(root,id+".rudi.json");
  assert.equal(JSON.parse(readFileSync(file)).version,1);
  assert.deepEqual(run("read",{id}).plan,current.plan);
  task({id:child.id,parentId:"",group:"Delivery"});
  assert.equal(current.plan.tasks[1].parentId,undefined);
  assert.equal(current.plan.tasks[0].status,"Planned");
  assert.equal(current.plan.tasks[1].group,"Delivery");
  const restored=run("replace",{id,revision:current.revision,plan:original});
  assert.deepEqual(restored.plan,original);
  assert.throws(()=>run("replace",{id,revision:current.revision,plan:current.plan}),/changed/);
});

test("shared plans reject stale edits and assignment errors",t=>{
 const root=mkdtempSync(join(tmpdir(),"rudi-test-"));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const run=workspace(root);
 const id="demo";
 const a=run("create",{id,name:"Pilot",type:"campaign",month:"2027-01"});
 assert.equal(run("read",{id}).plan.type,"campaign");
 assert.throws(()=>run("read",{id:"../demo"}));
 assert.throws(()=>run("create",{id,name:"Duplicate",month:"2027-01"}));
 const b=run("member",{id,revision:a.revision,member:{type:"agent",name:"Scout"}});
 const task={name:"Research",assignee:"Scout",start:"2027-01-02"};
 assert.throws(()=>run("task",{id,revision:a.revision,task}),/changed/);
 assert.throws(()=>run("task",{id,revision:b.revision,task:{...task,assignee:"Wrong"}}),/member/);
 const c=run("task",{id,revision:b.revision,task});
 assert.equal(run("inbox",{id,name:"Scout"}).tasks[0].name,"Research");
 const entry=c.plan.tasks[0];
 const d=run("task",{id,revision:c.revision,task:{id:entry.id,status:"Done"}});
 assert.equal(d.plan.tasks[0].status,"Done");
 assert.equal(run("list",{}).length,1);
});
test("a registered plan is discovered and edited only in its project directory",t=>{
 const root=mkdtempSync(join(tmpdir(),"rudi-index-"));
 const folder=mkdtempSync(join(tmpdir(),"rudi-app-"));
 t.after(()=>[root,folder].forEach(path=>rmSync(path,{recursive:true,force:true})));
 const id="music",local=workspace(folder);
 const {revision}=local("create",{id,name:"Music",month:"2026-12",type:"project"});
 local("create",{id:"other",name:"Other",month:"2026-12",type:"project"});
 const run=workspace(root,{[id]:folder});
 assert.deepEqual(run("list").map(row=>row.id),[id]);
 run("brief",{id,revision,name:"Updated"});
 assert.equal(local("read",{id}).plan.name,"Updated");
 assert.throws(()=>run("brief",{id,revision,name:"Old"}),/changed/);
 assert.deepEqual(workspace(root)("list"),[]);
});

test("CLI loads only registrations scoped to the selected workspace",t=>{
 const home=mkdtempSync(join(tmpdir(),"rudi-home-"));
 t.after(()=>rmSync(home,{recursive:true,force:true}));
 const config=join(home,".config","rudi-projects"), folder=join(home,"app");
 mkdirSync(config,{recursive:true});
 mkdirSync(folder);
 const id="music";
 workspace(folder)("create",{id,name:"Music",type:"project",month:"2026-12"});
 writeFileSync(join(config,"locations.json"),JSON.stringify({[home]:{music:folder}}));
 const list=dir=>JSON.parse(execFileSync(process.execPath,["scripts/projects.mjs","list","--registered","--dir",dir],{env:{...process.env,HOME:home}}));
 assert.equal(list(home)[0]?.id,id);
 assert.deepEqual(list(config),[]);
 workspace(home,{})("create",{id,name:"Duplicate",type:"project",month:"2026-12"});
 assert.match(list(home)[0].error,/duplicate/);
 assert.throws(()=>workspace(home,{music:folder})("read",{id}),/Duplicate/);
});

test("direct CLI access ignores a conflicting registration for the same ID",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-direct-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const config=join(home,".config","rudi-projects");
  mkdirSync(config,{recursive:true});
  const id="example";
  const {revision}=workspace(home,{})("create",{id,name:"Selected",month:"2026-12"});
  writeFileSync(join(config,"locations.json"),JSON.stringify({[home]:{[id]:config}}));
  const result=JSON.parse(execFileSync(process.execPath,
    ["scripts/projects.mjs","list","{}","--direct","--dir",home],{env:{...process.env,HOME:home}}));
  assert.deepEqual(result,[{id,name:"Selected",type:"project",revision}]);
});

test("a registered plan cannot be silently recreated by the editor after removal",t=>{
  const root=mkdtempSync(join(tmpdir(),"rudi-removed-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const folder=join(root,"app");
  mkdirSync(folder);
  const id="music",run=workspace(root,{[id]:folder});
  assert.throws(()=>run("read",{id}),/Registered plan unavailable/);
  assert.throws(()=>run("initialize",{id,plan:{name:"Blank",type:"project",month:"2026-12"}}),
    /Registered plan unavailable/);
  assert.deepEqual(workspace(folder,{})("list"),[]);
});

test("an ancestor symlink cannot redirect a live registration to a different workspace",t=>{
  const root=mkdtempSync(join(tmpdir(),"rudi-link-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const id="music",parent=join(root,"records"),other=join(root,"unrelated");
  for(const dir of [parent,other]){
    const folder=join(dir,id);
    mkdirSync(folder,{recursive:true});
    workspace(folder,{})("create",{id,name:dir===parent?"Expected":"Other",month:"2026-12"});
  }
  const run=workspace(root,{[id]:join(parent,id)});
  assert.equal(run("read",{id}).plan.name,"Expected");
  renameSync(parent,join(root,"saved"));
  symlinkSync(other,parent,"dir");
  assert.throws(()=>run("read",{id}),/link/i);
  assert.ok(run("list")[0].error);
});

test("malformed and duplicate index entries fail before any plan is selected",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-index-input-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const config=join(home,".config","rudi-projects");
  mkdirSync(config,{recursive:true});
  const file=join(config,"locations.json");
  const list=()=>execFileSync(process.execPath,["scripts/projects.mjs","list","--registered","--dir",home],
    {env:{...process.env,HOME:home},stdio:"pipe"});
  for(const raw of [
    `{"${home}":{"music":"/a","music":"/b"}}`,
    `{"${home}":{"music":"${home}/../other"}}`,
    `{"${home}":{"music":"relative"}}`,
    `{"${home}":[]}`
  ]){
    writeFileSync(file,raw);
    assert.throws(list,/Invalid project/);
  }
});

test("a running workspace rejects writes after registration changes",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-reload-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const config=join(home,".config","rudi-projects"), target=join(home,"app");
  mkdirSync(config,{recursive:true});
  mkdirSync(target);
  const id="demo",run=workspace(target,{});
  const {revision}=run("create",{id,name:"Initial",month:"2026-12"});
  const index=join(config,"locations.json");
  writeFileSync(index,JSON.stringify({[home]:{[id]:target}}));
  const script=`
    import {workspace} from "./src/workspace.mjs";
    import {writeFileSync} from "node:fs";
    import assert from "node:assert/strict";
    const selected=workspace(process.env.HOME);
    const id="demo",{revision}=selected("read",{id});
    writeFileSync(process.argv[1],"{}");
    assert.throws(()=>selected("brief",{id,revision,name:"Stale edit"}),/registration changed/i);`;
  execFileSync(process.execPath,["--input-type=module","-e",script,index],
    {env:{...process.env,HOME:home},stdio:"pipe"});
  assert.equal(run("read",{id}).revision,revision);
});

test("replacement of a workspace directory stops registered writes",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-mount-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const root=join(home,"shared"), local=join(home,"app");
  mkdirSync(root);
  mkdirSync(local);
  const id="demo",project=workspace(local,{});
  const {revision}=project("create",{id,name:"Initial",month:"2026-12"});
  const selected=workspace(root,{[id]:local});
  renameSync(root,join(home,"detached"));
  mkdirSync(root);
  assert.throws(()=>selected("brief",{id,revision,name:"Stale edit"}),/workspace changed/i);
  assert.equal(project("read",{id}).revision,revision);
});

test("a dangling direct entry still conflicts with the registered plan",t=>{
  const root=mkdtempSync(join(tmpdir(),"rudi-conflict-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const folder=join(root,"app"),id="music";
  mkdirSync(folder);
  workspace(folder,{})("create",{id,name:"Music",month:"2026-12"});
  symlinkSync(join(root,"missing"),join(root,id+".rudi.json"));
  assert.throws(()=>workspace(root,{[id]:folder})("read",{id}),/Duplicate/);
  assert.throws(()=>workspace(root,{})("create",{id,name:"Conflict",month:"2026-12"}),/exists/);
});

test("a session pins a registered folder even if its replacement has identical bytes",t=>{
  const root=mkdtempSync(join(tmpdir(),"rudi-pin-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const id="music",folder=join(root,"music"),data={id,name:"Original",month:"2026-12"};
  mkdirSync(folder);
  workspace(folder,{})("create",data);
  const run=workspace(root,{[id]:folder});
  const {revision}=run("read",{id});
  renameSync(folder,join(root,"original"));
  mkdirSync(folder);
  const replacement=workspace(folder,{});
  assert.equal(replacement("create",data).revision,revision);
  assert.throws(()=>run("brief",{id,revision,name:"Wrong folder"}),/workspace changed/i);
  assert.equal(replacement("read",{id}).revision,revision);
});

test("a stale registration cannot recreate a missing plan via create",t=>{
  const root=mkdtempSync(join(tmpdir(),"rudi-no-recreate-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const id="music",dir=join(root,"app");
  mkdirSync(dir);
  const run=workspace(root,{[id]:dir});
  assert.throws(()=>run("create",{id,name:"Removed",month:"2026-12"}),/direct/i);
  assert.deepEqual(workspace(dir,{})("list"),[]);
});

test("task priorities rank ready work without releasing holds and retirement is revision checked",t=>{
  const root=mkdtempSync(join(tmpdir(),"work-priority-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const run=workspace(root,{}),id="scope";
  let current=run("create",{id,name:"Launch",month:"2028-01",type:"project",supervisor:"Rae"});
  const edit=(task,command="tasks_save")=>current=runTool(run,command,{id,revision:current.revision,task});
  edit({name:"First",start:"2028-01-01"});
  const first=current.plan.tasks[0].id;
  edit({name:"Second",start:"2028-02-23",assignee:"Rae"});
  const second=current.plan.tasks[1].id;
  edit({name:"Held",start:"2028-02-01",priority:"Urgent",needs:[first]});
  const report=()=>run("report",{id});
  edit({id:second,priority:"High"});
  assert.deepEqual(report().attention.ready,[second,first]);
  assert.equal(report().attention.waiting.length,1);
  assert.equal(current.plan.tasks[1].start,"2028-02-23");
  assert.throws(()=>edit({id:second,priority:"Top"}));
  assert.throws(()=>edit({id:second,retired:{}}));
  const previous=current.revision;
  const retire={id:second,retireReason:"Changed direction",retiredBy:"Rae"};
  assert.throws(()=>edit({...retire,status:"Done"}));
  edit(retire);
  assert.equal(report().total,2);
  assert.deepEqual(report().attention.ready,[first]);
  assert.equal(run("inbox",{id,name:"Rae"}).tasks.length,0);
  assert.ok(!JSON.stringify(report()).includes("Changed direction"));
  assert.throws(()=>runTool(run,"tasks_save",{id,revision:previous,task:{id:second,restore:true}}),/changed/);
  edit({id:second,restore:true},"projects_task");
  assert.equal(report().total,3);
  assert.equal(run("inbox",{id,name:"Rae"}).tasks[0].priority,"High");
  edit({id:second,priority:"Normal"});
  assert.deepEqual(report().attention.ready,[first,second]);
});
