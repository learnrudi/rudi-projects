import assert from "node:assert/strict";
import test from "node:test";
import {spawnSync} from "node:child_process";
import {existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {groupedWorkspace,workspace} from "../src/workspace.mjs";
import {execute} from "../src/mcp.mjs";

const examples=[
  ["design","project","projects","Project Manager"],
  ["outreach","campaign","campaigns","Campaign Manager"],
  ["support","operation","operations","Operations Manager"]
];
const args=(id,type)=>({id,type,month:"2027-01",name:"Test "+id,supervisor:"Ari"});
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),"workspace-tree-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const run=groupedWorkspace(root);
  const record=(kind,id)=>join(root,kind,id,"initiative.rudi.json");
  const cli=(verbs,input="")=>spawnSync(process.execPath,["scripts/projects.mjs",...verbs,"--workspace-tree","--dir",root],{input,encoding:"utf8"});
  return {root,run,record,cli};
}

test("create all categories from one root, reopen, edit and preserve private work",t=>{
  const {root,run,record}=fixture(t);
  assert.deepEqual(run("list"),[]);
  assert.deepEqual(readdirSync(root),[]);
  for(const [id,type,category,manager] of examples){
    const created=execute(run,"create",args(id,type));
    assert.equal(created.plan.type,type==="operation"?"role":type);
    assert.equal(created.plan.team[1].name,manager);
    const path=record(category,id),folder=join(root,category,id);
    assert.equal(JSON.parse(readFileSync(path)).edition,id);
    assert.deepEqual(readdirSync(root).sort(),["campaigns","operations","projects"]);
    assert.deepEqual(readdirSync(folder).sort(),["README.md","activity","deliverables","documents","initiative.rudi.json","research"]);
    assert.deepEqual(readdirSync(join(folder,"activity")).sort(),["evidence","handoffs","reviews"]);
    const note=join(folder,"documents","initiative.rudi.json");
    writeFileSync(note,"private data");
    const fresh=groupedWorkspace(root);
    const result=fresh("brief",{id,revision:created.revision,name:"Example"});
    assert.equal(fresh("read",{id}).revision,result.revision);
    assert.throws(()=>run("brief",{id,revision:created.revision,name:"Old"}),/changed/);
    assert.equal(readFileSync(note,"utf8"),"private data");
    assert.equal(result.plan.library,undefined);
    assert.ok(!existsSync(join(root,id+".rudi.json")));
  }
  assert.deepEqual(run("list").map(x=>x.type),["project","campaign","role"]);
  assert.deepEqual(workspace(root,{})("list"),[]);
  assert.throws(()=>workspace(root,{})("create",args("support","project")),/workspace-tree/);
});

test("only explicit creates build folders and a workspace never guesses a missing plan",t=>{
  const {root,run,cli}=fixture(t);
  for(const flags of [[],["--registered"],["--direct","--registered"],["--direct","--initiative-tree"]])
    assert.notEqual(cli(["list",...flags]).status,0);
  assert.throws(()=>run("read",{id:"absent"}),/No existing/);
  assert.throws(()=>run("initialize",{id:"absent"}),/only edits existing/);
  for(const id of ["../escape","CAPS","-wrong","a".repeat(65)])assert.throws(()=>run("create",args(id,"campaign")),/plan ID/);
  assert.throws(()=>run("create",args("empty","other")),/Unknown plan type/);
  assert.throws(()=>run("create",{...args("weekly","role"),endDate:"2027-03-01"}),/Operations/);
  assert.deepEqual(readdirSync(root),[]);
  writeFileSync(join(root,"busy.rudi.json.lock"),"saving");
  assert.throws(()=>run("create",args("busy","project")),{code:"EEXIST"});
  assert.equal(readFileSync(join(root,"busy.rudi.json.lock"),"utf8"),"saving");
  run("create",args("weekly","role"));
  assert.throws(()=>run("create",args("weekly","campaign")),/exists/);
  mkdirSync(join(root,"projects","partial"));
  assert.throws(()=>run("create",args("partial","project")),/exists/);
  assert.ok(run("list").find(x=>x.id==="partial").error);
});

test("one identity for CLI, stdio MCP and cross-category prerequisites",t=>{
  const {root,cli,run}=fixture(t);
  const created=cli(["create","--direct"],JSON.stringify(args("one","campaign")));
  assert.equal(created.status,0,created.stderr);
  const calls=[["create",args("two","operation")],["list",{}],["report",{id:"two"}]];
  const request=calls.map(([cmd,fields],i)=>JSON.stringify({id:i+1,jsonrpc:"2.0",method:"tools/call",
    params:{name:"projects_"+cmd,arguments:fields}})).join("\n")+"\n";
  const result=cli(["mcp","--direct"],request);
  assert.equal(result.status,0,result.stderr);
  const [made,rows,report]=result.stdout.trim().split("\n").map(s=>JSON.parse(JSON.parse(s).result.content[0].text));
  assert.equal(report.revision,made.revision);
  assert.deepEqual(rows,run("list"));
  const [first,second]=rows.map(({id,revision})=>run("task",{id,revision,task:{name:"Sample",start:"2027-01-04"}}));
  const taskId=second.plan.tasks[0].id;
  run("prerequisite",{id:"two",taskId,revision:second.revision,prerequisite:{project:"one",task:first.plan.tasks[0].id}});
  assert.equal(groupedWorkspace(root)("prerequisites",{id:"two"}).tasks[0].prerequisites[0].name,"Sample");
});

test("mismatched categories, duplicate IDs, aliases and replacements fail closed",t=>{
  const {root,record,run}=fixture(t);
  const {revision}=run("create",args("one","project"));
  const path=record("projects","one"),raw=readFileSync(path);
  const moved=join(root,"operations","one");
  renameSync(join(root,"projects","one"),moved);
  assert.throws(()=>groupedWorkspace(root)("read",{id:"one"}),/does not match/);
  mkdirSync(join(root,"projects","one"));
  writeFileSync(path,raw);
  assert.throws(()=>run("read",{id:"one"}),/Duplicate/);
  renameSync(moved,join(root,"other"));
  assert.throws(()=>run("brief",{id:"one",revision,name:"Changed"}),/location changed/);
  const next=groupedWorkspace(root);
  next("read",{id:"one"});
  renameSync(join(root,"projects"),join(root,"original"));
  symlinkSync(join(root,"original"),join(root,"projects"));
  assert.throws(()=>next("list"),/directory/);
  assert.throws(()=>next("brief",{id:"one",revision,name:"Changed"}),/directory/);
  assert.throws(()=>next("create",args("escape","project")),/directory/);
  assert.deepEqual(readFileSync(path),raw);
});

test("linked records, linked folders and flat shadows cannot become initiatives",t=>{
  const {root,run,record}=fixture(t);
  run("create",args("first","project"));
  linkSync(record("projects","first"),join(root,"alias"));
  assert.throws(()=>run("read",{id:"first"}),/Invalid initiative/);
  symlinkSync(join(root,"projects","first"),join(root,"campaigns","second"));
  assert.throws(()=>run("read",{id:"second"}),/directory/);
  writeFileSync(join(root,"third.rudi.json"),"legacy");
  assert.throws(()=>run("create",args("third","campaign")),/legacy/);
});

test("hosted links reserve IDs without becoming editable plans",t=>{
  const {root,run}=fixture(t);
  const folder=join(root,"campaigns","outreach");
  mkdirSync(folder,{recursive:true});
  const link={version:1,client:"sample",slug:"outreach",type:"campaign",registration:"a".repeat(64),
    url:"https://sample.learnrudi.com/projects/outreach"};
  const save=value=>writeFileSync(join(folder,"hosted.json"),JSON.stringify(value)+"\n");
  save(link);
  assert.deepEqual(run("list"),[]);
  assert.throws(()=>run("read",{id:"outreach"}),/Hosted initiative/);
  assert.throws(()=>run("create",args("outreach","project")),/exists/);
  assert.throws(()=>workspace(root,{})("create",args("outreach","project")),/workspace-tree/);
  assert.throws(()=>workspace(join(root,"campaigns"),{})("create",args("outreach","campaign")),/Nested initiative/);
  run("create",args("other","project"));
  assert.deepEqual(run("list").map(row=>row.id),["other"]);
  save({url:link.url,...link});
  assert.throws(()=>run("list"),/link mismatch/);
  save({...link,extra:"unsupported"});
  assert.throws(()=>run("list"),/link mismatch/);
  save({...link,url:"https://example.org/"});
  assert.throws(()=>run("list"),/link mismatch/);
  writeFileSync(join(folder,"initiative.rudi.json"),"{}");
  assert.throws(()=>run("list"),/conflicting/);
});
