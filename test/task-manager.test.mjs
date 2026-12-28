import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {once} from "node:events";
import {mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {examplePlans} from "../scripts/examples.mjs";
import {projectsExample} from "../scripts/projects-example.mjs";
import {monitor} from "../scripts/monitor.mjs";
import {pilotReport} from "../scripts/task-manager-pilot.mjs";
import {page} from "../src/shell.mjs";
import {serve} from "../src/serve.mjs";
import {workspace} from "../src/workspace.mjs";
import {execute,tools} from "../src/mcp.mjs";
import {encodePlan,planStore} from "../src/plan.mjs";
import {taskReport,reportChanges} from "../src/task-manager.mjs";

const id="building-rudi-projects";
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),"manager-"));
  const path=join(dir,id+".rudi.json");
  const plan=projectsExample();
  plan.tasks[0].notes="private-marker";
  plan.team[1].context="private-marker";
  plan.deliverables[0].notes="private-marker";
  writeFileSync(path,encodePlan(plan,id));
  const run=workspace(dir,{});
  const before=statSync(path).mtimeMs;
  const contents=readFileSync(path);
  t.after(()=>{
    try{
      assert.deepEqual(readdirSync(dir),[id+".rudi.json"]);
      assert.equal(statSync(path).mtimeMs,before);
      assert.deepEqual(readFileSync(path),contents);
    }finally{rmSync(dir,{recursive:true,force:true})}
  });
  return {dir,run};
}

test("pilot separates reported status from local evidence, including missing Git",()=>{
  const plan=projectsExample(),before=structuredClone(plan);
  const report=taskReport(plan);
  assert.deepEqual(plan,before);
  assert.deepEqual(report.counts,{Done:20,"In progress":1,Planned:7,Blocked:1});
  assert.equal(report.total,29);
  assert.equal(report.supervisor,"Brandon Z. Hoff");
  assert.deepEqual(report.attention,{blockers:["pilot"],waiting:["pin","setup","data","access","isolation","release"],
    ready:["devices"],decisions:["pilot","release"],reviews:["editor"],unsupervised:[]});
  const hash="a".repeat(40);
  const evidence=pilotReport(()=>hash+" Merge pull request #2 from learnrudi/test\n"+
    hash+" Merge pull request #3 from other/repo").evidence;
  assert.deepEqual(evidence.matched,[{id:"pr-2",commit:hash}]);
  assert.equal(evidence.unconfirmed.length,19);
  assert.equal(pilotReport(()=>{throw Error("Unavailable")}).evidence.available,false);
});

test("campaigns and roles use the same scoped report without private records",()=>{
  const [,campaign,role]=examplePlans();
  for(const plan of [campaign,role]){
    const report=taskReport(plan);
    assert.equal(report.type,plan.type);
    assert.equal(report.total,plan.tasks.length);
    assert.equal(report.deliverables.length,plan.deliverables?.length??0);
    assert.doesNotMatch(JSON.stringify(report),/"(prospects|sequences|email|sources|comments|notes|skills)":/);
    assert.throws(()=>reportChanges(report,{...report,type:"project"}),/changed/);
  }
});

test("do not compare reports from different workspaces sharing a plan number",()=>{
  const report={...taskReport(projectsExample()),planId:3,planUuid:"original"};
  assert.throws(()=>reportChanges(report,{...report,planUuid:"other"}),/selection/);
});

test("an inherited dependency cannot make a blocked subtask eligible",()=>{
  const plan=projectsExample();
  plan.tasks.find(t=>t.id==="data").needs=[];
  assert.deepEqual(taskReport(plan).tasks.find(t=>t.id==="data").waitingFor,["pilot"]);
  plan.tasks.find(t=>t.id==="editor").status="Blocked";
  assert.deepEqual(taskReport(plan).attention.ready,[]);
  plan.team[1].supervisor="";
  assert.deepEqual(taskReport(plan).attention.unsupervised,["Codex"]);
});

test("direct reports use only the selected validated file and fail without creation",t=>{
  const {run}=fixture(t);
  const result=execute(run,"report",{id});
  assert.equal(result.revision,run("read",{id}).revision);
  assert.doesNotMatch(JSON.stringify(result),/private-marker|https:|"(library|permissions|comments|notes)":/);
  assert.throws(()=>execute(run,"report",{id,task:{}}),/Unknown field/);
  for(const other of ["../bad","missing"])assert.throws(()=>run("report",{id:other}));
  assert.throws(()=>taskReport({type:"unknown"}),/Unknown plan type/);
  assert.equal(tools.find(t=>t.name==="projects_report").annotations.readOnlyHint,true);
  const manifest=JSON.parse(readFileSync("manifest.json","utf8"));
  assert.ok(manifest.provides.tools.includes("projects_report"));
});

test("CLI and MCP report the same facts without changing the plan",t=>{
  const {dir}=fixture(t);
  function cli(command,input,flags=[]){
    return spawnSync(process.execPath,["scripts/projects.mjs",command,"--direct","--dir",dir,...flags],
      {input:JSON.stringify(input)+"\n",encoding:"utf8",timeout:5000});
  }
  const result=cli("report",{id});
  assert.equal(result.status,0,result.stderr);
  const direct=JSON.parse(result.stdout);
  const request={jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"projects_report",arguments:{id}}};
  const rpc=JSON.parse(cli("mcp",request).stdout);
  const other=JSON.parse(rpc.result.content[0].text);
  assert.deepEqual({...direct,checkedAt:null},{...other,checkedAt:null});
  assert.equal(other.id,id);
  assert.equal(other.total,29);
  const bad=cli("report",{id},["--every","0","--checks","2"]);
  assert.equal(bad.status,1);
  assert.match(bad.stderr,/--every/);
});

test("a dedicated manager session denies edits, broad reads and other project IDs",t=>{
  const {dir,run}=fixture(t);
  const {revision}=run("read",{id});
  const requests=[{},...[
    ["projects_report",{id}],["projects_report",{id:"elsewhere"}],
    ["projects_task",{id,revision,task:{id:"pilot",status:"Done"}}],
    ["projects_read",{id}],["projects_list",{}]
  ].map(([name,args])=>({name,arguments:args}))];
  const input=requests.map((params,i)=>JSON.stringify({jsonrpc:"2.0",id:i+1,
    method:i?"tools/call":"tools/list",params})).join("\n")+"\n";
  function session(flags,requests=input){
    return spawnSync(process.execPath,["scripts/projects.mjs","mcp","--dir",dir,...flags],
      {encoding:"utf8",input:requests,timeout:5000});
  }
  const result=session(["--report-only",id,"--direct"]);
  assert.equal(result.status,0,result.stderr);
  const [catalog,ok,other,...denied]=result.stdout.trim().split("\n").map(line=>JSON.parse(line));
  assert.deepEqual(catalog.result.tools.map(t=>t.name),["projects_report"]);
  assert.equal(JSON.parse(ok.result.content[0].text).revision,revision);
  assert.match(other.result.content[0].text,/Outside the selected project/);
  assert.equal(denied.length,3);
  for(const reply of denied)assert.equal(reply.error.code,-32601);
  for(const flags of [["--report-only"],["--report-only="+id,"--direct"],
    ["--report-only",id,"--registered"],["--report-only","../bad","--direct"]]){
    assert.equal(session(flags).status,1);
  }
  const missing=session(["--report-only","missing","--direct"],input.replaceAll(id,"missing"));
  assert.match(missing.stdout,/Project report unavailable/);
  assert.doesNotMatch(missing.stdout,/\.rudi\.json|ENOENT/);
});

test("foreground checks compare consecutive snapshots and stop at the limit",async()=>{
  const plan=projectsExample(),results=[];
  let calls=0;
  await monitor(()=>taskReport(plan),15,3,value=>results.push(value),async ms=>{
    assert.equal(ms,900000);
    calls++;
    if(calls===1){
      plan.tasks.find(t=>t.id==="devices").status="In progress";
      plan.team.push({name:"Runner",type:"agent",supervisor:"Brandon Z. Hoff"});
      plan.deliverables.pop();
    }else plan.tasks[0].notes="private change";
  });
  assert.equal(calls,2);
  assert.equal(results.length,3);
  assert.deepEqual(results[1].changes.map(x=>x.change),["Planned → In progress","added","removed"]);
  assert.deepEqual(results[2].changes,[]);
});

test("missing or changed supervisor and unavailable source stop repeated checks",async()=>{
  const initial=taskReport(projectsExample());
  const missing={...initial,supervisor:null};
  const fail=()=>assert.fail("unexpected emission");
  await assert.rejects(monitor(()=>missing,1,3,fail),/owner/);
  await assert.rejects(monitor(()=>initial,0,3,fail),/every/);
  assert.throws(()=>reportChanges(initial,{...initial,id:"different"}),/changed/);
  for(const second of [()=>missing,()=>{throw Error("Unavailable")}]){
    const emitted=[];
    await assert.rejects(monitor(()=>emitted.length?second():initial,1,4,r=>emitted.push(r),async()=>{}),
      /changed|Unavailable/);
    assert.equal(emitted.length,1);
  }
});

test("monitoring browser storage preserves the older editor's conflict check",()=>{
  const plan=projectsExample();
  let raw=encodePlan(plan,id);
  const store=planStore(()=>({getItem:()=>raw,setItem:()=>assert.fail("unexpected write")}),"/projects",id);
  const original=store.load();
  plan.tasks[0].status="Blocked";
  raw=encodePlan(plan,id);
  assert.equal(store.peek().tasks[0].status,"Blocked");
  assert.equal(store.save(original),false);
  raw=null;
  assert.throws(()=>store.peek(),/Missing/);
});

test("loopback checks are scoped, GET only, private and separate from viewers",async t=>{
  const {run}=fixture(t);
  let url;
  const server=serve(run,id,value=>{url=value});
  server.unref();
  t.after(()=>server.close());
  await once(server,"listening");
  const response=await fetch(url+"/task-manager");
  assert.equal(response.headers.get("cache-control"),"no-store");
  const report=await response.json();
  assert.equal(report.id,id);
  assert.doesNotMatch(JSON.stringify(report),/private-marker/);
  assert.equal((await fetch(url+"/task-manager",{method:"POST"})).status,405);
  assert.equal((await fetch(url+"/task-manager?other=1")).status,404);
  assert.equal((await fetch(url+"/other/task-manager")).status,404);
  for(const mode of [{reviewed:{}},{connected:true}]){
    assert.doesNotMatch(page(mode),/function openManager|function taskReport|managerControls/);
  }
});

test("a weekly report resolves dependencies outside its totals, preferring the week's status",()=>{
  const plan=examplePlans()[2];
  const [first,second]=plan.tasks;
  const scoped={...plan,tasks:[{...second,status:"Planned",needs:[first.id]}]};
  const report=taskReport(scoped,new Date(),undefined,plan.tasks);
  assert.equal(report.total,1);
  assert.equal(report.tasks[0].ready,true);
  scoped.tasks.push({...first,status:"Blocked"});
  assert.deepEqual(taskReport(scoped,new Date(),undefined,plan.tasks).tasks[0].waitingFor,[first.id]);
});
