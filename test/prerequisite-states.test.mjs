import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {workspace} from "../src/workspace.mjs";
import {execute,tools} from "../src/mcp.mjs";
import {taskReport,reportChanges} from "../src/task-manager.mjs";
import {createPlan,validatePlan} from "../src/plan.mjs";
import {prerequisiteStates,unmetPrerequisites} from "../src/prerequisites.mjs";
import {monitor} from "../scripts/monitor.mjs";
import {addDays,localDay} from "../src/weekly.mjs";

const day=n=>addDays(localDay(),n);
const unavailable={state:"Unavailable",met:false};
function space(t,{sourceDays=[1,3],workDays=[10,14]}={}){
  const dir=mkdtempSync(join(tmpdir(),"prerequisite-states-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=workspace(dir,{});
  const send=(action,id,args)=>execute(run,action,{id,revision:run("read",{id}).revision,...args});
  const month=day(-40).slice(0,7),endDate=day(200);
  for(const [id,name] of [["harbor","Harbor pilot"],["permit","Permit review"]])
    execute(run,"create",{id,name,type:"project",month,endDate});
  const task=(id,name,[start,end],extra={})=>send("task",id,{task:{name,start:day(start),end:day(end),...extra}}).plan.tasks.at(-1).id;
  send("member","harbor",{member:{type:"human",name:"Ari"}});
  const grant=task("permit","Permit granted",sourceDays);
  const build=task("harbor","Build the dock",workDays,{assignee:"Ari"});
  const other=task("harbor","Order timber",workDays,{assignee:"Ari"});
  const link=(taskId=build,target=grant)=>send("prerequisite","harbor",{taskId,prerequisite:{project:"permit",task:target}});
  const change=(id,task)=>send("task",id,{task});
  const report=()=>execute(run,"report",{id:"harbor"});
  const row=id=>report().tasks.find(t=>t.id===id);
  return {dir,run,send,task,link,change,report,row,grant,build,other};
}

test("a report returns the prerequisite's status, due date, source revision and read time",t=>{
  const s=space(t);
  s.link();
  const before=Date.now();
  const row=s.row(s.build);
  const [entry]=row.prerequisites;
  const {workspace:folder,checkedAt,...facts}=entry;
  assert.deepEqual(facts,{project:"permit",task:s.grant,projectName:"Permit review",name:"Permit granted",kind:"work",
    status:"Planned",owner:"",start:day(1),due:day(3),state:"Waiting",met:false,revision:s.run("read",{id:"permit"}).revision});
  assert.ok(Date.parse(checkedAt)>=before-1000&&Date.parse(checkedAt)<=Date.now());
  assert.match(folder,/^[0-9a-f-]{36}$/);
  assert.deepEqual([row.ready,row.waitingFor,row.needs],[false,[],[]]);
  const {attention}=s.report();
  assert.deepEqual([attention.ready,attention.waiting,attention.blockers],[[s.other],[s.build],[]]);
  assert.deepEqual(execute(s.run,"read",{id:"harbor"}).plan.tasks[0].prerequisites.map(p=>p.state),["Waiting"]);
  assert.equal(Object.hasOwn(s.row(s.other),"prerequisites"),false);
});

test("a readable prerequisite names its owner wherever its other details are returned",t=>{
  const s=space(t);
  s.link();
  const owner=()=>s.row(s.build).prerequisites[0].owner;
  assert.equal(owner(),"");
  s.send("member","permit",{member:{type:"human",name:"Mira Sol"}});
  s.change("permit",{id:s.grant,assignee:"Mira Sol"});
  const found={report:s.row(s.build),read:execute(s.run,"read",{id:"harbor"}).plan.tasks[0],
    inbox:execute(s.run,"inbox",{id:"harbor",name:"Ari"}).tasks[0],
    prerequisites:execute(s.run,"prerequisites",{id:"harbor"}).tasks[0]};
  for(const [action,row] of Object.entries(found))assert.equal(row.prerequisites[0].owner,"Mira Sol",action);
  // The waiting plan still saves three IDs and nothing else.
  assert.doesNotMatch(readFileSync(join(s.dir,"harbor.rudi.json"),"utf8"),/Mira/);
});

test("completing a prerequisite clears only its own link, and reopening it restores the block",t=>{
  const s=space(t);
  const survey=s.task("permit","Survey signed",[1,2]);
  s.link();s.link(s.build,survey);
  const saved=readFileSync(join(s.dir,"harbor.rudi.json"),"utf8");
  const states=()=>s.row(s.build).prerequisites.map(p=>p.state);
  s.change("permit",{id:s.grant,status:"Done"});
  assert.deepEqual([states(),s.row(s.build).ready],[["Complete","Waiting"],false]);
  s.change("permit",{id:survey,status:"Done"});
  assert.deepEqual([states(),s.row(s.build).ready],[["Complete","Complete"],true]);
  s.change("permit",{id:s.grant,status:"In progress"});
  assert.deepEqual([states(),s.row(s.build).ready],[["Waiting","Complete"],false]);
  assert.equal(readFileSync(join(s.dir,"harbor.rudi.json"),"utf8"),saved,"Dates and statuses never change by themselves");
});

test("the four states and the date warning follow the approved rules",()=>{
  const now=new Date(2027,1,10,9);
  const ref={workspace:"0b9f7a52-6f0e-4c39-9d1b-2f1f3f0c1a77",project:"permit",task:"t"};
  const source=(due,status="Planned",age=0)=>()=>({projectName:"Permit",name:"Grant",kind:"decision",status,start:due,due,
    revision:"r",checkedAt:new Date(now-age).toISOString()});
  const state=(start,read)=>{
    const [item]=prerequisiteStates({start,prerequisites:[ref]},undefined,read,now);
    return [item.state,item.met,!!item.warning];
  };
  assert.deepEqual(state("2027-02-11",source("2027-02-10")),["Waiting",false,false]);
  assert.deepEqual(state("2027-02-10",source("2027-02-10")),["Blocked",false,true]);
  assert.deepEqual(state("2027-02-09",source("2027-02-20")),["Blocked",false,true]);
  assert.deepEqual(state("2027-02-20",source("2027-02-09")),["Overdue",false,false]);
  assert.deepEqual(state("2027-02-11",source("2027-02-15")),["Waiting",false,true]);
  assert.deepEqual(state("2027-02-11",source("2027-02-09","Done")),["Complete",true,false]);
  assert.deepEqual(state("2027-02-11",source("2027-02-09","Done",119000)),["Complete",true,false]);
  // Only Done finishes a prerequisite.
  for(const status of ["In progress","Blocked"])
    assert.deepEqual(state("2027-02-11",source("2027-02-10",status)),["Waiting",false,false],status);
  // An old answer, a wrong clock or no answer never counts as complete.
  for(const read of [source("2027-02-09","Done",121000),source("2027-02-09","Done",-121000),()=>undefined,undefined,
    ()=>({...source("2027-02-09","Done")(),checkedAt:undefined})])
    assert.deepEqual(prerequisiteStates({start:"2027-02-11",prerequisites:[ref]},undefined,read,now),[unavailable]);
  // Two unavailable links and a hidden one read as one, so the number stays private.
  const many=[ref,{...ref,task:"u"}];
  assert.deepEqual(prerequisiteStates({start:"2027-02-11",prerequisites:many,hiddenPrerequisites:true},undefined,null,now),[unavailable]);
  assert.equal(unmetPrerequisites([unavailable]),true);
  assert.equal(unmetPrerequisites(undefined),false);
});

test("subtasks follow the parent's prerequisites everywhere work is offered",t=>{
  const s=space(t);
  const child=s.task("harbor","Pour the footing",[10,11],{parentId:s.build,assignee:"Ari"});
  s.link();
  assert.deepEqual(s.row(child).prerequisites.map(({state,inherited})=>[state,inherited]),[["Waiting",true]]);
  assert.equal(s.row(child).ready,false);
  const inbox=()=>execute(s.run,"inbox",{id:"harbor",name:"Ari"}).tasks;
  const find=id=>inbox().find(t=>t.id===id);
  assert.deepEqual([find(child).ready,find(child).prerequisites[0].name],[false,"Permit granted"]);
  assert.equal(Object.hasOwn(find(s.other),"ready"),false);
  s.change("permit",{id:s.grant,status:"Done"});
  assert.deepEqual([s.row(child).ready,find(child).ready],[true,true]);
  s.link(child);
  assert.equal(s.row(child).prerequisites.length,1,"The same link on both is one prerequisite");
});

test("an unreadable source is one generic state that never releases work or names anything",t=>{
  const s=space(t);
  s.send("member","permit",{member:{type:"human",name:"Mira Sol"}});
  const survey=s.task("permit","Survey signed",[1,2],{status:"Done",assignee:"Mira Sol"});
  s.link();s.link(s.build,survey);
  s.change("permit",{id:s.grant,status:"Done",assignee:"Mira Sol"});
  assert.equal(s.row(s.build).ready,true);
  const file=join(s.dir,"permit.rudi.json"),raw=readFileSync(file,"utf8");
  const check=()=>{
    for(const [action,args] of [["report",{}],["read",{}],["inbox",{name:"Ari"}],["prerequisites",{}]]){
      const text=JSON.stringify(execute(s.run,action,{id:"harbor",...args}));
      assert.doesNotMatch(text,/permit|survey|mira|"owner"/i,action);
      assert.ok(!text.includes(s.grant)&&!text.includes(survey),action);
    }
    assert.deepEqual(s.row(s.build).prerequisites,[unavailable]);
    assert.equal(s.row(s.build).ready,false);
    assert.ok(s.report().attention.waiting.includes(s.build));
  };
  writeFileSync(file,"{damaged");check();
  writeFileSync(file,raw.replace(/"version":\d/,'"version":9'));check();
  renameSync(file,join(s.dir,"permit.old"));check();
});

test("a lookup returns prerequisites and finds dependents without a copy in the source",t=>{
  const s=space(t);
  const child=s.task("harbor","Pour the footing",[10,11],{parentId:s.build});
  s.link();
  const {tasks,dependents,revision}=execute(s.run,"prerequisites",{id:"harbor"});
  assert.equal(revision,s.run("read",{id:"harbor"}).revision);
  assert.deepEqual(tasks.map(t=>[t.id,t.ready]),[[s.build,false],[child,false]]);
  assert.deepEqual(dependents,[]);
  const reverse=execute(s.run,"prerequisites",{id:"permit"});
  assert.deepEqual(reverse.tasks,[]);
  assert.deepEqual(reverse.dependents.map(({project,projectName,id,name,status,prerequisite})=>({project,projectName,id,name,status,prerequisite})),
    [{project:"harbor",projectName:"Harbor pilot",id:s.build,name:"Build the dock",status:"Planned",prerequisite:s.grant}]);
  assert.deepEqual(execute(s.run,"prerequisites",{id:"harbor",taskId:s.other}).tasks,[]);
  assert.throws(()=>execute(s.run,"prerequisites",{id:"harbor",taskId:"missing"}),/Unknown task/);
  // A dependent that cannot be read is left out, not counted.
  renameSync(join(s.dir,"harbor.rudi.json"),join(s.dir,"harbor.old"));
  assert.deepEqual(execute(s.run,"prerequisites",{id:"permit"}).dependents,[]);
});

test("a reporting-only session shows a generic state and never reads another project",t=>{
  const s=space(t);
  s.send("member","permit",{member:{type:"human",name:"Mira Sol"}});
  s.link();s.change("permit",{id:s.grant,status:"Done",assignee:"Mira Sol"});
  const call=(name,args,id)=>JSON.stringify({jsonrpc:"2.0",id,method:"tools/call",params:{name,arguments:args}});
  const session=(flags,...requests)=>{
    const result=spawnSync(process.execPath,["scripts/projects.mjs","mcp",...flags,"--dir",s.dir],{encoding:"utf8",input:requests.join("\n")+"\n"});
    assert.equal(result.status,0,result.stderr);
    return result.stdout.trim().split("\n").map(line=>JSON.parse(line));
  };
  const [limited,denied]=session(["--report-only","harbor","--direct"],call("projects_report",{id:"harbor"},1),call("projects_prerequisites",{id:"harbor"},2));
  const text=limited.result.content[0].text;
  assert.doesNotMatch(text,/permit|mira|"owner"/i);
  assert.ok(!text.includes(s.grant));
  const report=JSON.parse(text);
  assert.deepEqual(report.tasks.find(t=>t.id===s.build).prerequisites,[unavailable]);
  assert.deepEqual(report.attention.ready,[s.other]);
  assert.equal(denied.error.code,-32601);
  const [open]=session(["--direct"],call("projects_report",{id:"harbor"},1));
  assert.equal(JSON.parse(open.result.content[0].text).tasks.find(t=>t.id===s.build).ready,true);
});

test("CLI and MCP offer the same tools, and a person can confirm a folder from the CLI",t=>{
  const s=space(t);
  const names=tools.map(t=>t.name);
  for(const name of ["projects_prerequisite","projects_prerequisites"])assert.ok(names.includes(name),name);
  assert.equal(tools.find(t=>t.name==="projects_prerequisites").annotations.readOnlyHint,true);
  assert.equal(tools.find(t=>t.name==="projects_prerequisite").annotations.readOnlyHint,false);
  const manifest=JSON.parse(readFileSync("manifest.json","utf8")).provides.tools;
  assert.deepEqual([...manifest].sort(),[...names].sort());
  const cli=(command,input)=>spawnSync(process.execPath,["scripts/projects.mjs",command,JSON.stringify(input),"--direct","--dir",s.dir],{encoding:"utf8"});
  const {revision}=s.run("read",{id:"harbor"});
  const added=cli("prerequisite",{id:"harbor",revision,taskId:s.build,prerequisite:{project:"permit",task:s.grant}});
  assert.equal(added.status,0,added.stderr);
  assert.equal(JSON.parse(added.stdout).changed,true);
  const confirmed=cli("confirm-folder",{as:"original"});
  assert.equal(confirmed.status,0,confirmed.stderr);
  assert.equal(JSON.parse(confirmed.stdout).confirmed,true);
  assert.equal(cli("confirm-folder",{as:"maybe"}).status,1);
  assert.match(spawnSync(process.execPath,["scripts/projects.mjs","--help"],{encoding:"utf8"}).stdout,/confirm-folder/);
});

test("repeated checks report a changed prerequisite, not a new read time",async t=>{
  const s=space(t);
  s.send("member","harbor",{member:{type:"human",name:"Lee"}});
  s.link();
  const supervised=()=>({...s.report(),supervisor:"Ari"});
  const results=[];
  let step=0;
  await monitor(supervised,15,4,value=>results.push(value),async()=>{
    step++;
    if(step===1)s.change("permit",{id:s.grant,notes:"Private note"});
    if(step===2)s.change("permit",{id:s.grant,status:"Done"});
  });
  assert.deepEqual(results.slice(1).map(r=>r.changes.map(c=>[c.id,c.change])),[[],[[s.build,"prerequisite changed"]],[]]);
  assert.deepEqual(reportChanges(s.report(),s.report()),[]);
});

test("a plan without prerequisites reports exactly what it did before",()=>{
  const plan=validatePlan({...createPlan("Plain","2027-02"),tasks:[{id:"a",name:"A",group:"G",kind:"work",status:"Planned",
    start:"2027-02-01",end:"2027-02-02",needs:[],notes:"",assignee:"",lead:""}]});
  const {tasks,attention}=taskReport(plan);
  assert.deepEqual(tasks,[{id:"a",name:"A",status:"Planned",assignee:"",kind:"work",start:"2027-02-01",end:"2027-02-02",
    parentId:undefined,needs:[],waitingFor:[],commentCount:0,ready:true}]);
  assert.deepEqual(Object.keys(attention),["blockers","decisions","waiting","ready","unsupervised","reviews"]);
});
