import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {hostname,tmpdir} from "node:os";
import {join} from "node:path";
import {workspace} from "../src/workspace.mjs";
import {execute} from "../src/mcp.mjs";

function space(t,name="plans"){
  const root=mkdtempSync(join(tmpdir(),"prerequisites-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,name);
  mkdirSync(dir);
  return {root,dir,...open(dir)};
}
// Made-up projects. Each helper reads the current revision first, as an agent would.
function open(dir,locations={}){
  const run=workspace(dir,locations);
  const saved=id=>run("read",{id});
  const send=(action,id,args)=>execute(run,action,{id,revision:saved(id).revision,...args});
  const project=(id,name=id)=>execute(run,"create",{id,name,type:"project",month:"2027-02"});
  const task=(id,name,extra={})=>send("task",id,{task:{name,start:"2027-02-08",end:"2027-02-12",...extra}}).plan.tasks.at(-1).id;
  const change=(id,task)=>send("task",id,{task});
  const link=(id,taskId,project,task,operation="add")=>send("prerequisite",id,{taskId,prerequisite:{project,task},operation});
  const file=id=>join(dir,id+".rudi.json");
  const refs=(id,taskId)=>JSON.parse(readFileSync(file(id),"utf8")).plan.tasks.find(t=>t.id===taskId).prerequisites??[];
  return {run,saved,send,project,task,change,link,file,refs};
}
function pair(t){
  const s=space(t);
  s.project("harbor","Harbor pilot");s.project("permit","Permit review");
  return {...s,build:s.task("harbor","Build the dock"),paint:s.task("harbor","Paint the dock"),
    file1:s.task("permit","File the permit"),grant:s.task("permit","Permit granted",{kind:"decision",end:"2027-02-08"})};
}

test("one directed link is saved on the dependent task, in both directions between two projects",t=>{
  const s=pair(t);
  const source=readFileSync(s.file("permit"),"utf8");
  const result=s.link("harbor",s.build,"permit",s.grant);
  assert.equal(result.changed,true);
  assert.equal(readFileSync(s.file("permit"),"utf8"),source,"The source project is never written");
  const [saved]=s.refs("harbor",s.build);
  assert.deepEqual({project:saved.project,task:saved.task},{project:"permit",task:s.grant});
  assert.match(saved.workspace,/^[0-9a-f-]{36}$/);
  assert.equal(JSON.parse(readFileSync(s.file("harbor"),"utf8")).version,3);
  assert.deepEqual(s.saved("harbor").plan.tasks[0].needs,[],"Local dependencies stay separate");
  // Another task the other way is not a cycle.
  s.link("permit",s.file1,"harbor",s.paint);
  assert.equal(s.refs("permit",s.file1).length,1);
  // Several prerequisites on one task.
  s.link("harbor",s.paint,"permit",s.grant);
  s.project("survey");
  s.link("harbor",s.paint,"survey",s.task("survey","Measure the site"));
  assert.equal(s.refs("harbor",s.paint).length,2);
});

test("retries are safe, stale saves are refused, and self or same-project links are rejected",t=>{
  const s=pair(t);
  const first=s.saved("harbor").revision;
  const {revision}=s.link("harbor",s.build,"permit",s.grant);
  const again=s.link("harbor",s.build,"permit",s.grant);
  assert.deepEqual([again.changed,again.revision],[false,revision]);
  assert.equal(s.refs("harbor",s.build).length,1);
  const input={id:"harbor",revision:first,taskId:s.build,prerequisite:{project:"permit",task:s.file1}};
  assert.throws(()=>execute(s.run,"prerequisite",input),/changed/);
  assert.throws(()=>s.link("harbor",s.build,"harbor",s.build),/itself/);
  assert.throws(()=>s.link("harbor",s.build,"harbor",s.paint),/same project/);
  assert.throws(()=>s.link("harbor",s.build,"permit","missing"),/can't be found/);
  assert.throws(()=>s.link("harbor",s.build,"nowhere",s.grant),/can't be found/);
  assert.throws(()=>s.link("harbor","missing","permit",s.grant),/Unknown task/);
  assert.throws(()=>s.send("task","harbor",{task:{id:s.build,prerequisites:[]}}),/Unknown field/);
  assert.equal(s.link("harbor",s.build,"permit",s.grant,"remove").changed,true);
  assert.equal(s.link("harbor",s.build,"permit",s.grant,"remove").changed,false);
  assert.equal(JSON.parse(readFileSync(s.file("harbor"),"utf8")).version,1,"The last link removed restores the original format");
});

test("cycles are refused through two and three projects, local dependencies and subtasks",t=>{
  const s=pair(t);
  s.project("survey");
  const measure=s.task("survey","Measure the site");
  s.link("harbor",s.build,"permit",s.file1);
  assert.throws(()=>s.link("permit",s.file1,"harbor",s.build),/cycle/);
  s.link("permit",s.file1,"survey",measure);
  const before=readFileSync(s.file("survey"),"utf8");
  assert.throws(()=>s.link("survey",measure,"harbor",s.build),/cycle/);
  assert.equal(readFileSync(s.file("survey"),"utf8"),before);
  assert.equal(existsSync(s.file("survey")+".lock"),false);
  // A later local dependency can close the loop as well.
  const report=s.task("survey","Write the report");
  s.link("survey",report,"harbor",s.build);
  assert.throws(()=>s.change("survey",{id:measure,needs:[report]}),/cycle/);
  s.change("survey",{id:report,needs:[measure]});
  // A subtask waits for its parent's prerequisites, and a parent for its subtasks.
  const s2=pair(t);
  const child=s2.task("harbor","Pour the footing",{parentId:s2.build});
  s2.link("harbor",s2.build,"permit",s2.file1);
  assert.throws(()=>s2.link("permit",s2.file1,"harbor",child),/cycle/);
  s2.link("permit",s2.grant,"harbor",s2.paint);
  const sub=s2.task("harbor","Second coat",{parentId:s2.paint});
  assert.throws(()=>s2.link("harbor",sub,"permit",s2.grant),/cycle/);
});

test("two simultaneous saves that would form a cycle never both succeed",{timeout:120000},async t=>{
  const s=pair(t);
  const attempt=(id,taskId,project,task)=>new Promise(resolve=>{
    const {revision}=s.saved(id);
    const child=spawn(process.execPath,["scripts/projects.mjs","prerequisite",
      JSON.stringify({id,revision,taskId,prerequisite:{project,task}}),"--direct","--dir",s.dir]);
    let error="";
    child.stderr.on("data",text=>{error+=text});
    child.on("close",code=>resolve({code,error}));
  });
  let saved=0;
  for(let round=0;round<12;round++){
    const results=await Promise.all([attempt("harbor",s.build,"permit",s.file1),attempt("permit",s.file1,"harbor",s.build)]);
    const passed=results.filter(r=>r.code===0).length;
    assert.ok(passed<2,"Both halves of a cycle were saved");
    for(const {code,error} of results)if(code)assert.match(error,/cycle|being saved/);
    saved+=passed;
    assert.deepEqual(readdirSync(s.dir).filter(name=>/lock|rudi\.json\./.test(name)),[]);
    if(s.refs("harbor",s.build).length)s.link("harbor",s.build,"permit",s.file1,"remove");
    if(s.refs("permit",s.file1).length)s.link("permit",s.file1,"harbor",s.build,"remove");
  }
  assert.ok(saved>0,"At least one side normally wins");
});

test("a link waits for a dependency change under way in the same chain and ignores a dead one",t=>{
  const s=pair(t);
  const lock=s.file("permit")+".lock";
  const hold=pid=>writeFileSync(lock,JSON.stringify({saving:"dependencies",host:hostname(),pid}));
  hold(process.pid);
  assert.throws(()=>s.link("harbor",s.build,"permit",s.file1),/being saved/);
  assert.equal(existsSync(s.file("harbor")+".lock"),false);
  // An ordinary save next door does not change any dependency.
  writeFileSync(lock,"saving");
  s.link("harbor",s.build,"permit",s.file1);
  // A crash leaves the same plan lock as before. It must not block other plans.
  hold(2**22+12345);
  s.link("harbor",s.paint,"permit",s.file1);
  assert.throws(()=>s.change("permit",{id:s.grant,name:"Blocked by its own lock"}),/EEXIST/);
});

test("renamed projects and tasks keep their link, and titles never relink",t=>{
  const s=pair(t);
  s.link("harbor",s.build,"permit",s.file1);
  const saved=s.refs("harbor",s.build);
  s.change("permit",{id:s.file1,name:"Submit the application"});
  s.send("brief","permit",{name:"City approvals"});
  assert.deepEqual(s.refs("harbor",s.build),saved);
  const [entry]=s.send("task","harbor",{task:{id:s.build,notes:"Edited"}}).plan.tasks[0].prerequisites;
  assert.deepEqual([entry.projectName,entry.name],["City approvals","Submit the application"]);
  // The original is gone. A new task with the old title is a different task.
  const {plan,revision}=s.saved("permit");
  s.run("replace",{id:"permit",revision,plan:{...plan,tasks:plan.tasks.filter(t=>t.id!==s.file1)}});
  s.task("permit","Submit the application");
  assert.deepEqual(execute(s.run,"read",{id:"harbor"}).plan.tasks[0].prerequisites,[{state:"Unavailable",met:false}]);
});

test("a renamed plan folder keeps its links and a copied one never resolves to its own copies",t=>{
  const s=pair(t);
  s.link("harbor",s.build,"permit",s.file1);
  s.change("permit",{id:s.file1,status:"Done"});
  const state=dir=>execute(workspace(dir,{}),"read",{id:"harbor"}).plan.tasks[0].prerequisites[0].state;
  assert.equal(state(s.dir),"Complete");
  const moved=join(s.root,"renamed");
  renameSync(s.dir,moved);
  assert.equal(state(moved),"Complete");
  const copy=join(s.root,"copy");
  cpSync(moved,copy,{recursive:true,preserveTimestamps:true});
  assert.equal(state(copy),"Unavailable");
  assert.equal(state(moved),"Complete");
  const inside=open(copy);
  assert.throws(()=>inside.link("harbor",s.paint,"permit",s.grant),/copied or moved/);
  // Someone states what the folder is. A copy gets its own identity and stays separate.
  workspace(copy,{})("confirm-folder",{as:"copy"});
  assert.equal(state(copy),"Unavailable");
  assert.equal(inside.link("harbor",s.paint,"permit",s.grant).changed,true);
  // A restored folder is confirmed as the original.
  const restored=join(s.root,"restored");
  cpSync(moved,restored,{recursive:true});
  assert.equal(state(restored),"Unavailable");
  workspace(restored,{})("confirm-folder",{as:"original"});
  assert.equal(state(restored),"Complete");
  assert.throws(()=>workspace(restored,{})("confirm-folder",{as:"other"}),/original or copy/);
});

test("a plan moved to another folder, or a repointed registration, is Unavailable",t=>{
  const s=space(t);
  s.project("harbor");
  const build=s.task("harbor","Build the dock");
  const city=join(s.root,"city"),other=join(s.root,"other");
  for(const dir of [city,other])mkdirSync(dir);
  const source=open(city);
  source.project("permit");
  const grant=source.task("permit","Permit granted",{status:"Done"});
  const wide=open(s.dir,{permit:city});
  wide.link("harbor",build,"permit",grant);
  const state=run=>execute(run,"read",{id:"harbor"}).plan.tasks[0].prerequisites;
  assert.equal(state(wide.run)[0].state,"Complete");
  assert.deepEqual(state(s.run),[{state:"Unavailable",met:false}],"A direct session does not follow registrations");
  cpSync(source.file("permit"),join(other,"permit.rudi.json"));
  assert.deepEqual(state(workspace(s.dir,{permit:other})),[{state:"Unavailable",met:false}]);
  assert.throws(()=>open(s.dir,{permit:other}).link("harbor",build,"permit","missing"),/can't be found/);
  renameSync(source.file("permit"),join(city,"moved.rudi.json"));
  assert.deepEqual(state(wide.run),[{state:"Unavailable",met:false}]);
});

test("a registered dependent links back through the opened workspace",t=>{
  const s=space(t);
  s.project("harbor");
  const build=s.task("harbor","Build the dock");
  const city=join(s.root,"city");
  mkdirSync(city);
  open(city).project("permit");
  const file=open(city).task("permit","File the permit");
  const wide=open(s.dir,{permit:city});
  assert.equal(wide.link("permit",file,"harbor",build).changed,true);
  assert.throws(()=>wide.link("harbor",build,"permit",file),/cycle/);
  // From its own folder the other end is out of reach. Existing work can still be edited.
  const alone=open(city);
  assert.deepEqual(execute(alone.run,"read",{id:"permit"}).plan.tasks[0].prerequisites,[{state:"Unavailable",met:false}]);
  alone.change("permit",{id:file,notes:"Edited here"});
  assert.equal(alone.refs("permit",file).length,1);
  alone.task("permit","Pay the fee",{parentId:file});
  // Work that would newly wait on something that cannot be checked is refused.
  const later=alone.task("permit","Post the notice");
  assert.throws(()=>alone.change("permit",{id:later,needs:[file]}),/can't be checked/);
  wide.change("permit",{id:later,needs:[file]});
});

test("an unavailable link is removed only on request",t=>{
  const s=pair(t);
  s.link("harbor",s.build,"permit",s.file1);
  s.link("harbor",s.build,"permit",s.grant);
  const kept=s.refs("harbor",s.build)[1];
  const {plan,revision}=s.saved("permit");
  s.run("replace",{id:"permit",revision,plan:{...plan,tasks:plan.tasks.filter(t=>t.id!==s.file1)}});
  s.change("harbor",{id:s.build,status:"In progress"});
  assert.equal(s.refs("harbor",s.build).length,2);
  const clear=()=>s.send("prerequisite","harbor",{taskId:s.build,operation:"remove-unavailable"});
  assert.equal(clear().changed,true);
  assert.deepEqual(s.refs("harbor",s.build),[kept]);
  assert.equal(clear().changed,false);
  assert.throws(()=>s.send("prerequisite","harbor",{taskId:s.build}),/Choose/);
});

test("Undo can restore a link while its project is away, but nobody can add one then",t=>{
  const s=pair(t);
  s.link("harbor",s.build,"permit",s.file1);
  const linked=s.saved("harbor");
  renameSync(s.file("permit"),join(s.root,"away"));
  const without=linked.plan.tasks.map(({prerequisites,...task})=>task);
  const {revision}=s.run("replace",{id:"harbor",revision:linked.revision,plan:{...linked.plan,tasks:without}});
  assert.throws(()=>open(s.dir).run("replace",{id:"harbor",revision,plan:linked.plan}),/can't be found/);
  s.run("replace",{id:"harbor",revision,plan:linked.plan});
  assert.deepEqual(s.refs("harbor",s.build),linked.plan.tasks[0].prerequisites);
  const moved=linked.plan.tasks.map(task=>task.id===s.paint?{...task,prerequisites:linked.plan.tasks[0].prerequisites}:task);
  assert.throws(()=>s.run("replace",{id:"harbor",revision:s.saved("harbor").revision,plan:{...linked.plan,tasks:moved}}),/can't be found/);
});
