import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {cpSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,utimesSync,writeFileSync} from "node:fs";
import {hostname,tmpdir} from "node:os";
import {join} from "node:path";
import {workspace} from "../src/workspace.mjs";
import {diskSource} from "../src/folder-identity.mjs";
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

test("Undo restores a link only while the other project can be checked",t=>{
  const s=pair(t);
  s.link("harbor",s.build,"permit",s.file1);
  const linked=s.saved("harbor"),undo=revision=>s.run("replace",{id:"harbor",revision,plan:linked.plan});
  const {revision}=s.run("replace",{id:"harbor",revision:linked.revision,plan:{...linked.plan,tasks:linked.plan.tasks.map(({prerequisites,...task})=>task)}});
  // Another tool links the other way. The file is then away or damaged when someone chooses Undo.
  s.link("permit",s.file1,"harbor",s.build);
  const saved=readFileSync(s.file("permit"),"utf8"),before=readFileSync(s.file("harbor"),"utf8");
  assert.throws(()=>undo(revision),/cycle/);
  renameSync(s.file("permit"),join(s.root,"away"));
  assert.throws(()=>undo(revision),/can't be/);
  writeFileSync(s.file("permit"),"{}");
  assert.throws(()=>undo(revision),/can't be/);
  assert.equal(readFileSync(s.file("harbor"),"utf8"),before);
  writeFileSync(s.file("permit"),saved);
  s.link("permit",s.file1,"harbor",s.build,"remove");
  undo(revision);
  assert.equal(s.refs("harbor",s.build).length,1);
});

test("a chain is refused while a plan in the middle is missing, and a deleted task can come back safely",t=>{
  const s=pair(t);
  s.project("survey");
  const measure=s.task("survey","Measure the site");
  s.link("permit",s.file1,"harbor",s.build);
  s.link("survey",measure,"permit",s.file1);
  assert.throws(()=>s.link("harbor",s.build,"survey",measure),/cycle/);
  const away=join(s.root,"away");
  renameSync(s.file("permit"),away);
  assert.throws(()=>s.link("harbor",s.build,"survey",measure),/can't be checked for cycles/);
  // Undoing a deletion brings back a task that other projects can already wait for.
  const full=s.saved("harbor");
  const {revision}=s.run("replace",{id:"harbor",revision:full.revision,plan:{...full.plan,tasks:full.plan.tasks.filter(t=>t.id!==s.build)}});
  const [{workspace:folder}]=s.refs("survey",measure),ref={workspace:folder,project:"survey",task:measure};
  const back={...full.plan,tasks:full.plan.tasks.map(t=>t.id===s.build?{...t,prerequisites:[ref]}:t)};
  assert.throws(()=>s.run("replace",{id:"harbor",revision,plan:back}),/can't be checked for cycles/);
  // Nothing can wait for a brand-new task yet, so a gap further along cannot hide a loop.
  const now=s.saved("harbor"),fresh={...now.plan.tasks[0],id:"timber",name:"Order timber",prerequisites:[ref]};
  s.run("replace",{id:"harbor",revision:now.revision,plan:{...now.plan,tasks:[...now.plan.tasks,fresh]}});
  assert.equal(s.refs("harbor","timber").length,1);
});

test("a folder number that repeats on another disk is not proof of the same folder",t=>{
  const s=pair(t);
  s.link("harbor",s.build,"permit",s.file1);
  s.change("permit",{id:s.file1,status:"Done"});
  const state=()=>execute(workspace(s.dir,{}),"read",{id:"harbor"}).plan.tasks[0].prerequisites[0].state;
  const place=join(s.dir,".rudi-workspace.json"),saved=JSON.parse(readFileSync(place,"utf8"));
  assert.equal(state(),"Complete");
  // An older modified date also moves the creation date back on a Mac. It is still the same folder.
  utimesSync(s.dir,new Date("2020-01-01"),new Date("2020-01-01"));
  assert.equal(state(),"Complete");
  const parts=saved.folders[0].split(":");
  assert.ok(parts.length>1,"A folder number and its disk");
  for(const at of parts.keys()){
    const other=parts.map((part,i)=>i===at?part.slice(0,-1)+(part.endsWith("1")?"2":"1"):part).join(":");
    writeFileSync(place,JSON.stringify({...saved,folders:[other]}));
    assert.equal(state(),"Unavailable","Part "+at);
  }
  writeFileSync(place,JSON.stringify({...saved,folders:[parts[0]]}));
  assert.equal(state(),"Unavailable");
});

// Scratch disk images, so nothing here depends on the disks of the computer running the test.
function disks(t,format,count){
  const root=mkdtempSync(join(tmpdir(),"prerequisite-disk-")),mounted=new Set();
  const attach=(image,disk)=>{execFileSync("hdiutil",["attach","-quiet","-nobrowse","-mountpoint",disk,image]);mounted.add(disk)};
  const detach=disk=>{execFileSync("hdiutil",["detach","-quiet","-force",disk]);mounted.delete(disk)};
  t.after(()=>{for(const disk of mounted)detach(disk);rmSync(root,{recursive:true,force:true})});
  const all=Array.from({length:count},(_,n)=>{
    const disk=join(root,"disk"+n),image=join(root,n+".dmg");
    mkdirSync(disk);
    execFileSync("hdiutil",["create","-quiet","-size","16m","-fs",format,"-volname","PLANS",image]);
    attach(image,disk);
    return disk;
  });
  // Put the second disk where the first one was.
  all.swap=()=>{for(const disk of [...all])detach(disk);attach(join(root,"1.dmg"),all[0])};
  return all;
}
const mac={skip:process.platform!=="darwin"};

test("a dated copy on a second disk with the same folder number is not the original",mac,t=>{
  const s=pair(t),[first,second]=disks(t,"APFS",2),old=new Date("2020-01-01");
  utimesSync(s.dir,old,old);utimesSync(s.root,old,old);
  // Both disks are filled in the same order and keep every date, down to their top folders.
  const copy=(from,to)=>execFileSync("cp",["-Rp",from+"/.",to],{stdio:"ignore"});
  copy(s.root,first);
  const plans=disk=>open(join(disk,"plans")),state=disk=>execute(plans(disk).run,"read",{id:"harbor"}).plan.tasks[0].prerequisites[0].state;
  plans(first).link("harbor",s.build,"permit",s.file1);
  copy(first,second);
  assert.equal(lstatSync(join(first,"plans")).ino,lstatSync(join(second,"plans")).ino,"The numbers must match for this to test anything");
  plans(second).change("permit",{id:s.file1,status:"Done"});
  assert.deepEqual([state(first),state(second)],["Waiting","Unavailable"]);
  // Dates on the disk itself say nothing about the plans.
  utimesSync(first,new Date("2019-01-01"),new Date("2019-01-01"));
  assert.equal(state(first),"Waiting");
});

test("a disk swapped at the same place is noticed by a session that keeps running",mac,async t=>{
  const s=pair(t),both=disks(t,"HFS+",2),[first,second]=both;
  const copy=(from,to)=>execFileSync("cp",["-Rp",from+"/.",to],{stdio:"ignore"});
  copy(s.root,first);
  const session=open(join(first,"plans")),state=()=>execute(session.run,"read",{id:"harbor"}).plan.tasks[0].prerequisites[0].state;
  session.link("harbor",s.build,"permit",s.file1);
  copy(first,second);
  open(join(second,"plans")).change("permit",{id:s.file1,status:"Done"});
  // This format keeps whole seconds. Change both top folders inside one of them.
  await new Promise(done=>setTimeout(done,1000-Date.now()%1000+20));
  for(const disk of both)writeFileSync(join(disk,"note.txt"),"Same second");
  assert.equal(state(),"Waiting");
  both.swap();
  let after;
  try{after=state()}catch(error){after=error.message} // A session may also refuse a folder that changed.
  assert.notEqual(after,"Complete");
});

test("a network share is known by its server and name, never by the person signed in",()=>{
  const line=source=>"Filesystem 512-blocks Used Available Capacity Mounted on\n"+source+" 1000 10 990 2% /Volumes/Plans\n";
  const share=diskSource(line("//ari@files.example/Shared%20plans"));
  assert.match(share.network,/^[0-9a-f]{32}$/);
  assert.deepEqual(diskSource(line("//Bo;x@FILES.example/Shared%20plans")),share);
  assert.notDeepEqual(diskSource(line("//ari@other.example/Shared%20plans")),share);
  assert.notDeepEqual(diskSource(line("//ari@files.example/Old")),share);
  assert.deepEqual(diskSource(line("/dev/disk3s5")),{device:"/dev/disk3s5"});
  for(const other of ["map auto_home","files.example:/plans","devfs",""])assert.equal(diskSource(line(other)),null,other);
});

test("a disk that has no ID of its own cannot hold linked projects",mac,t=>{
  const [disk]=disks(t,"ExFAT",1),s=open(disk);
  s.project("harbor");s.project("permit");
  const build=s.task("harbor","Build the dock"),grant=s.task("permit","Permit granted");
  assert.throws(()=>s.link("harbor",build,"permit",grant),/FAT, ExFAT/);
  assert.throws(()=>s.run("confirm-folder",{as:"copy"}),/FAT, ExFAT/);
  assert.equal(existsSync(join(disk,".rudi-workspace.json")),false);
  // An ID file copied in from elsewhere gets the same reason, not advice to confirm the folder.
  const other=pair(t);
  other.link("harbor",other.build,"permit",other.file1);
  cpSync(join(other.dir,".rudi-workspace.json"),join(disk,".rudi-workspace.json"));
  assert.throws(()=>s.link("harbor",build,"permit",grant),/can't be identified/);
});

test("a check before deleting says whether Undo could bring the work back",t=>{
  const s=pair(t);
  s.link("harbor",s.build,"permit",s.file1);
  const child=s.task("harbor","Pour the footing",{parentId:s.build});
  s.change("harbor",{id:s.paint,needs:[s.build]});
  const free=s.task("harbor","Order timber");
  const undo=gone=>{
    const {plan,revision}=s.saved("harbor");
    const tasks=plan.tasks.filter(t=>t.id!==gone).map(t=>({...t,needs:t.needs.filter(id=>id!==gone)}));
    return s.run("check",{id:"harbor",revision,undo:true,plan:{...plan,tasks:tasks.map(t=>t.parentId===gone?{...t,parentId:undefined}:t)}}).undo;
  };
  const all=[s.build,child,s.paint,free];
  assert.deepEqual(all.map(undo),[true,true,true,true]);
  renameSync(s.file("permit"),join(s.root,"away"));
  assert.deepEqual(all.map(undo),[false,false,false,true]);
});

test("a damaged folder ID stays inside its folder and a person can replace it",t=>{
  const s=pair(t);
  const city=join(s.root,"city");
  mkdirSync(city);
  const source=open(city);
  source.project("survey");source.project("levels");
  const measure=source.task("survey","Measure the site"),level=source.task("levels","Check the levels");
  const wide=open(s.dir,{survey:city,levels:city});
  wide.link("harbor",s.build,"survey",measure);
  wide.link("harbor",s.paint,"permit",s.file1);
  wide.link("levels",level,"permit",s.file1);
  const place=join(city,".rudi-workspace.json");
  writeFileSync(place,"{");
  const answer=execute(wide.run,"prerequisites",{id:"harbor"});
  assert.deepEqual(answer.tasks.map(t=>t.prerequisites[0].state),["Unavailable","Waiting"]);
  // The dependent plan itself is readable, so it still counts.
  assert.deepEqual(execute(wide.run,"prerequisites",{id:"permit"}).dependents.map(d=>d.project),["harbor","levels"]);
  assert.deepEqual(execute(wide.run,"prerequisites",{id:"survey"}).dependents,[]);
  assert.throws(()=>wide.link("harbor",s.build,"survey",measure),error=>/damaged/.test(error.message)&&!error.message.includes(s.root));
  assert.throws(()=>source.run("confirm-folder",{as:"original"}),/damaged/);
  source.run("confirm-folder",{as:"copy"});
  assert.equal(wide.link("harbor",s.build,"survey",measure).changed,true);
});

test("repeating role work cannot wait for another project",t=>{
  const s=pair(t);
  execute(s.run,"create",{id:"office",name:"Office",type:"role",month:"2027-02"});
  const plain=s.task("office","Weekly check",{start:"2027-02-08",end:"2027-02-08"});
  const {plan,revision}=s.saved("office");
  s.run("replace",{id:"office",revision,plan:{...plan,tasks:plan.tasks.map(t=>({...t,cadence:"weekly",repeatFrom:t.start}))}});
  assert.throws(()=>s.link("office",plain,"permit",s.file1),/Repeating work/);
  assert.equal(s.link("office",s.task("office","One visit",{start:"2027-02-09",end:"2027-02-09"}),"permit",s.file1).changed,true);
});
