import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createPlan,validatePlan,encodePlan,decodePlan,removeTask,withTaskLinks} from "../src/plan.mjs";
import {scheduleSeries} from "../src/weekly.mjs";
import {workspace} from "../src/workspace.mjs";
import {execute} from "../src/mcp.mjs";

const task=id=>({id,kind:"work",status:"Planned",group:"Work",name:"Same title",start:"2027-01-05",
  end:"2027-01-05",needs:[],lead:"",assignee:"",notes:""});
const pair=(taskId,documentId)=>({taskId,documentId});
const pairs=[pair("a","first"),pair("b","first"),pair("a","second")];
function sample(type="project"){
  const library={folders:["Files"],items:[
    {id:"first",title:"Draft",url:"https://example.org/file"},
    {id:"second",title:"Draft",folder:"Files",filename:"plan.txt",data:"YWJj"}
  ],taskLinks:pairs};
  return validatePlan({...createPlan("Review","2027-01",type),tasks:[task("a"),task("b")],library});
}

test("a shared file has one copy with distinct, validated task references in this initiative",()=>{
  const plan=sample();
  const save=taskLinks=>validatePlan({...plan,library:{...plan.library,taskLinks}});
  for(const invalid of [null,{},[null],[pair("a","none")],[pair("unknown","first")],[pairs[0],pairs[0]]])
    assert.throws(()=>save(invalid),/task|linked/);
  assert.deepEqual(save([{...pairs[0],title:"stale title"}]).library.taskLinks,[pairs[0]]);
  assert.equal(save([]).library.taskLinks,undefined);
  const parent=validatePlan({...plan,tasks:[task("a"),{...task("b"),parentId:"a"}]});
  const after=removeTask(parent,"a");
  assert.deepEqual(after.library.items,plan.library.items);
  assert.deepEqual(after.library.taskLinks,[pair("b","first")]);
  assert.equal(after.tasks[0].parentId,undefined);
  assert.equal(removeTask(after,"b").library.taskLinks,undefined);
  assert.deepEqual(parent.library.taskLinks,pairs);
});

test("only files with task links require format 4, including files with prerequisites",()=>{
  const plan=sample();
  plan.endDate="2028-01-31";
  plan.tasks[0].prerequisites=[{workspace:"0b9f7a52-6f0e-4c39-9d1b-2f1f3f0c1a77",project:"release",task:"check"}];
  const raw=encodePlan(plan,"review");
  assert.equal(JSON.parse(raw).version,4);
  assert.deepEqual(decodePlan(raw).plan,plan);
  const lost=JSON.parse(raw);
  delete lost.plan.library.taskLinks;
  assert.throws(()=>decodePlan(JSON.stringify(lost)),/document links/);
  assert.throws(()=>decodePlan(raw.replace('"version":4','"version":3')),/document links/);
  assert.equal(JSON.parse(encodePlan(lost.plan,"review")).version,3);
  const repeated=scheduleSeries(sample("role"),"tasks","a","weekly");
  assert.ok(repeated.tasks.length>2);
  assert.deepEqual(decodePlan(encodePlan(repeated,"role")).plan.library.taskLinks,pairs);
});

test("workspace and MCP edits preserve document IDs and older full replacements fail safely",t=>{
  const dir=mkdtempSync(join(tmpdir(),"task-docs-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=workspace(dir,{}),id="example";
  const created=run("initialize",{id,plan:sample("campaign")});
  execute(run,"task",{id,revision:created.revision,task:{id:"a",name:"Renamed"}});
  const {plan,revision}=workspace(dir,{})("read",{id});
  assert.equal(plan.tasks[0].name,"Renamed");
  assert.deepEqual(plan.library.taskLinks,pairs);
  const unlinked={...plan,library:withTaskLinks(plan.library,[])};
  assert.throws(()=>run("replace",{id,revision,plan:unlinked}),/updated editor/);
  assert.deepEqual(decodePlan(readFileSync(join(dir,id+".rudi.json"),"utf8")).plan,plan);
  const result=run("replace",{id,revision,plan:unlinked,supportsTaskLinks:true});
  assert.deepEqual(result.plan.library.items,plan.library.items);
  assert.equal(result.plan.library.taskLinks,undefined);
});
