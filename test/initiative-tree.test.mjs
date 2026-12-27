import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {existsSync,linkSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {createRehearsal,id} from "../scripts/k12-tree-pilot.mjs";
import {initiativeWorkspace,workspace} from "../src/workspace.mjs";

function fixture(t){
  const root=createRehearsal();
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const folder=join(root,id);
  const file=join(folder,"initiative.rudi.json");
  return {root,folder,file,flat:join(root,id+".rudi.json"),run:initiativeWorkspace(root)};
}

test("one K–12 file survives switching from flat to nested, editing and rolling back",t=>{
  const {root,folder,file,flat}=fixture(t);
  const evidence=join(folder,"activity/evidence/example.txt");
  const original=readFileSync(evidence);
  renameSync(file,flat);
  const before=workspace(root,{})("read",{id});
  assert.equal(before.plan.team.length,10);
  assert.equal(before.plan.tasks.length,48);
  assert.equal(before.plan.tasks.filter(task=>task.kind==="decision").length,7);
  assert.equal(before.plan.deliverables.length,9);
  renameSync(flat,file);
  const run=initiativeWorkspace(root);
  assert.deepEqual(run("read",{id}),before);
  assert.deepEqual(run("list").map(row=>row.id),[id]);
  const task={id:"work-2",notes:"Rehearsed with a second school"};
  const saved=run("task",{id,revision:before.revision,task});
  const expected=structuredClone(before.plan);
  expected.tasks[1].notes=task.notes;
  assert.deepEqual(saved.plan,expected);
  assert.notEqual(saved.revision,before.revision);
  assert.throws(()=>run("task",{id,revision:before.revision,task}),/changed/);
  assert.deepEqual(initiativeWorkspace(root)("read",{id}),saved);
  assert.deepEqual(readdirSync(root),[id]);
  assert.deepEqual(readdirSync(folder).sort(),["README.md","activity","deliverables","documents","initiative.rudi.json","research"]);
  assert.deepEqual(readFileSync(evidence),original);
  renameSync(file,flat);
  assert.throws(()=>run("read",{id}),/location changed/);
  assert.deepEqual(workspace(root,{})("read",{id}),saved);
  assert.deepEqual(initiativeWorkspace(root)("read",{id}),saved);
});

test("ordinary creation and initialization cannot shadow a nested initiative",t=>{
  const {root,file,flat,run}=fixture(t);
  const legacy=workspace(root,{});
  const {plan}=run("read",{id});
  for(const action of ["create","initialize"])
    assert.throws(()=>legacy(action,{id,plan,name:"Duplicate",month:plan.month}),/Nested initiative/);
  assert.equal(existsSync(flat),false);
  writeFileSync(flat,readFileSync(file));
  const {revision}=legacy("read",{id});
  assert.throws(()=>legacy("brief",{id,revision,name:"Split"}),/Nested initiative/);
  assert.deepEqual(readFileSync(flat),readFileSync(file));
});

test("mixed layouts share one owner, lock namespace and prerequisite graph",t=>{
  const {root,folder,flat,run}=fixture(t);
  const legacy=workspace(root,{});
  assert.deepEqual(legacy("list"),[]);
  legacy("create",{id:"flat",name:"Legacy",type:"project",month:"2027-01"});
  const revision=run("read",{id:"flat"}).revision;
  const {plan}=run("task",{id:"flat",revision,task:{name:"Old task",start:"2027-01-01"}});
  assert.deepEqual(legacy("read",{id:"flat"}).plan,plan);
  writeFileSync(join(folder,"research/initiative.rudi.json"),"unrelated");
  assert.deepEqual(run("list").map(row=>row.id),["flat",id]);
  const ref={project:"flat",task:plan.tasks[0].id};
  const saved=run("prerequisite",{id,revision:run("read",{id}).revision,taskId:"work-48",prerequisite:ref});
  assert.equal(run("prerequisites",{id}).tasks[0].prerequisites[0].name,"Old task");
  assert.equal(initiativeWorkspace(root)("read",{id}).revision,saved.revision);
  writeFileSync(flat+".lock","saving");
  assert.throws(()=>run("brief",{id,revision:saved.revision,name:"Conflict"}),{code:"EEXIST"});
  assert.equal(readFileSync(flat+".lock","utf8"),"saving");
});

test("duplicates, removed records and missing IDs cannot turn into new plans",t=>{
  const {file,flat,run}=fixture(t);
  const prior=run("read",{id});
  const raw=readFileSync(file);
  writeFileSync(flat,raw);
  assert.equal(run("list").length,1);
  assert.match(run("list")[0].error,/duplicate/);
  assert.throws(()=>run("read",{id}),/Duplicate/);
  assert.throws(()=>run("brief",{id,revision:prior.revision,name:"Wrong"}),/Duplicate/);
  assert.deepEqual(readFileSync(flat),raw);
  assert.deepEqual(readFileSync(file),raw);
  renameSync(flat,flat+".off");
  renameSync(file,file+".off");
  assert.throws(()=>run("read",{id}),/No existing/);
  assert.throws(()=>run("read",{id:"../other"}),/plan ID/);
  for(const action of ["initialize","create"])
    assert.throws(()=>run(action,{id,plan:prior.plan}),/only edits existing/);
  assert.ok(!existsSync(flat)&&!existsSync(file));
});

test("reject a mismatched edition and data the current writer would discard",t=>{
  const {file,run}=fixture(t);
  const envelope=JSON.parse(readFileSync(file));
  writeFileSync(file,JSON.stringify({...envelope,edition:"other"}));
  assert.throws(()=>run("read",{id}),/Unrecognized/);
  for(const key of ["workspaces","activity","leadership"]){
    const raw=JSON.stringify({...envelope,plan:{...envelope.plan,[key]:{future:true}}});
    writeFileSync(file,raw);
    assert.throws(()=>run("read",{id}),/compatible writer/);
    assert.throws(()=>run("brief",{id,revision:"old",name:"New"}),/compatible writer/);
    assert.equal(readFileSync(file,"utf8"),raw);
  }
});

test("an unsupported editor submission or duplicate keys leave the original bytes alone",t=>{
  const {file,run}=fixture(t);
  const original=readFileSync(file,"utf8");
  const {revision,plan}=run("read",{id});
  const input={...plan,activity:{reviews:[]}};
  assert.throws(()=>run("replace",{id,revision,plan:input}),/compatible writer/);
  assert.equal(readFileSync(file,"utf8"),original);
  const duplicate=original.replace('{"version":','{"version":2,"version":');
  writeFileSync(file,duplicate);
  assert.throws(()=>run("read",{id}),/compatible writer/);
  assert.equal(readFileSync(file,"utf8"),duplicate);
});

test("stay in the selected directory across links and directory replacement",t=>{
  const {root,folder,file,run}=fixture(t);
  const {revision}=run("read",{id});
  const moved=join(root,".moved");
  renameSync(folder,moved);
  symlinkSync(moved,folder);
  assert.deepEqual(run("list"),[]);
  assert.throws(()=>run("read",{id}),/Linked/);
  renameSync(folder,folder+".link");
  mkdirSync(folder);
  const other=join(moved,"initiative.rudi.json");
  symlinkSync(other,file);
  assert.throws(()=>run("read",{id}),/Invalid initiative/);
  renameSync(file,file+".link");
  linkSync(other,file);
  assert.throws(()=>run("read",{id}),/Invalid initiative/);
  renameSync(file,file+".hardlink");
  writeFileSync(file,readFileSync(other));
  assert.throws(()=>run("brief",{id,revision,name:"Wrong"}),/location changed/);
  assert.deepEqual(readFileSync(file),readFileSync(other));
});

test("explicit direct CLI and stdio MCP resolve the same ID and latest revision",t=>{
  const {root,run}=fixture(t);
  function invoke(args,input=""){
    return spawnSync(process.execPath,["scripts/projects.mjs",...args,"--initiative-tree","--dir",root],
      {encoding:"utf8",input});
  }
  for(const flags of [[],["--registered"],["--registered","--direct"]]){
    assert.match(invoke(["list",...flags]).stderr,/requires --direct/);
  }
  const response=invoke(["list","--direct"]);
  assert.equal(response.status,0,response.stderr);
  const [entry]=JSON.parse(response.stdout);
  assert.equal(entry.id,id);
  const calls=[["read",{id}],["task",{id,revision:entry.revision,task:{id:"work-3",notes:"MCP rehearsal"}}],["read",{id}]];
  const requests=calls.map(([method,args],i)=>JSON.stringify({jsonrpc:"2.0",id:i+1,method:"tools/call",
    params:{name:"projects_"+method,arguments:args}})).join("\n")+"\n";
  const reply=invoke(["mcp","--direct"],requests);
  assert.equal(reply.status,0,reply.stderr);
  const [before,edit,after]=reply.stdout.trim().split("\n").map(line=>JSON.parse(JSON.parse(line).result.content[0].text));
  assert.equal(before.revision,entry.revision);
  assert.equal(after.revision,edit.revision);
  assert.equal(after.revision,run("read",{id}).revision);
  assert.equal(after.plan.tasks[2].notes,"MCP rehearsal");
  assert.equal(after.counts.deliverables,9);
});
