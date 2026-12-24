import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,decodePlan,encodePlan,validatePlan,updateTask,removeTask} from "../src/plan.mjs";
import {scheduleSeries} from "../src/weekly.mjs";

const folder="0b9f7a52-6f0e-4c39-9d1b-2f1f3f0c1a77";
const ref=(project,task,workspace=folder)=>({workspace,project,task});
const work=(id,extra={})=>({id,kind:"work",status:"Planned",start:"2027-02-08",end:"2027-02-12",needs:[],
  notes:"",name:"Task "+id,group:"Build",assignee:"",lead:"",...extra});
const plan=(tasks,extra={})=>validatePlan({...createPlan("Harbor pilot","2027-02"),tasks,...extra});

// Releases before finish dates accept only version 1. Releases with finish dates accept 1 and 2.
const earlierReleaseOpens=raw=>[1,2].includes(JSON.parse(raw).version);

test("only a plan with prerequisites in another project leaves the formats earlier releases open",()=>{
  const plain=plan([work("a")]);
  assert.equal(JSON.parse(encodePlan(plain,"harbor")).version,1);
  assert.equal(JSON.parse(encodePlan({...plain,endDate:"2029-02-28"},"harbor")).version,2);
  assert.doesNotMatch(encodePlan(plain,"harbor"),/prerequisites/i);

  const linked=plan([work("a",{prerequisites:[ref("permit","t1"),ref("survey","t9")]})]);
  const raw=encodePlan(linked,"harbor");
  assert.equal(earlierReleaseOpens(raw),false);
  assert.deepEqual(decodePlan(raw,"harbor").plan,linked);
  const long=encodePlan({...linked,endDate:"2029-02-28"},"harbor");
  assert.equal(earlierReleaseOpens(long),false);
  assert.equal(decodePlan(long).plan.endDate,"2029-02-28");
  assert.deepEqual(decodePlan(long).plan.tasks,linked.tasks);

  // A tool that keeps the envelope and loses the references is caught as well.
  const lost=JSON.parse(raw);
  delete lost.plan.tasks[0].prerequisites;
  assert.throws(()=>decodePlan(JSON.stringify(lost)),/missing its saved prerequisites/);
  assert.throws(()=>decodePlan(raw.replace('"version":3','"version":4')),/Unrecognized/);
});

test("a saved prerequisite is three IDs, listed once per task and kept through ordinary edits",()=>{
  const linked=plan([work("a",{prerequisites:[{...ref("permit","t1"),name:"Copied title",status:"Done"}]}),work("b",{needs:["a"]})]);
  assert.deepEqual(linked.tasks[0].prerequisites,[ref("permit","t1")]);
  assert.deepEqual(linked.tasks[1].needs,["a"]);
  assert.throws(()=>plan([work("a",{prerequisites:[ref("permit","t1"),ref("permit","t1")]})]),/already linked/);
  for(const wrong of [ref("../permit","t1"),ref("permit","t 1"),ref("permit","t1","folder"),{project:"permit",task:"t1"},null,"permit"])
    assert.throws(()=>plan([work("a",{prerequisites:[wrong]})]),/Invalid prerequisite/);
  assert.throws(()=>plan([work("a",{prerequisites:"permit"})]),/Invalid prerequisite/);
  assert.equal(Object.hasOwn(plan([work("a",{prerequisites:[]})]).tasks[0],"prerequisites"),false);

  const renamed=updateTask(linked,{...linked.tasks[0],name:"Renamed"});
  assert.deepEqual(renamed.tasks[0].prerequisites,[ref("permit","t1")]);
  assert.equal(encodePlan(removeTask(linked,"a"),"x").includes("prerequisites"),false);
  const role=validatePlan({...createPlan("Desk","2027-02","role"),tasks:[work("a",{end:"2027-02-08",prerequisites:[ref("permit","t1")]})]});
  assert.throws(()=>scheduleSeries(role,"tasks","a","weekly"),/without dependencies/);
});
