import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,validatePlan,updateTask,analytics} from "../../src/plan.mjs";
import {projectsExample} from "../../scripts/projects-example.mjs";
import {prepare} from "../request.mjs";
import {designChange} from "../rudi-design.mjs";
import {verificationInput} from "../rudi-check.mjs";
import {signature} from "../client-access.mjs";

const operator={email:"lead@example.org"};
const input=verificationInput(operator);
test("new projects use the original editor layout without inheriting records or branding",()=>{
  const expected=projectsExample().tabs.map(tab=>tab.id);
  for(const plan of [createPlan("Fresh","2027-01"),prepare(input,operator.email).plan]){
    assert.deepEqual(plan.tabs.map(tab=>tab.id),expected);
    assert.equal(plan.branding,undefined);
    assert.deepEqual(plan.tabs[1].items,[]);
    assert.equal(plan.tasks.length,0);
  }
  const custom=prepare({...input,accent:"#116c62"},operator.email).plan;
  assert.equal(custom.branding.header,"#116c62");
  delete custom.tabs;
  assert.equal(validatePlan(custom).tabs,undefined);
});

test("test design migration protects revisions, custom work, branding and other slugs",()=>{
  const previous=prepare({...input,accent:"#116c62"},operator.email);
  delete previous.plan.tabs;
  delete previous.clientName;
  const record={live:true,slug:"launch-verification",fingerprint:signature(previous)};
  const saved={...previous.plan,tasks:projectsExample().tasks,library:{folders:["Guides"],items:[]}};
  const result=designChange(operator,saved,record);
  assert.equal(result.next.branding,undefined);
  assert.deepEqual(result.next.tasks,saved.tasks);
  assert.deepEqual(result.next.library,saved.library);
  assert.equal(result.fingerprint,signature(prepare(input,operator.email)));
  assert.throws(()=>designChange(operator,saved,{...record,slug:"building-rudi-projects"}));
  assert.throws(()=>designChange(operator,{...saved,tabs:projectsExample().tabs},record));
  assert.throws(()=>designChange(operator,{...saved,branding:{name:"custom"}},record));
});

test("only reviewed completions affect the error rate and reopening clears stale outcomes",()=>{
  const plan=projectsExample();
  const task=plan.tasks.find(t=>t.status==="Done"&&!plan.tasks.some(other=>other.parentId===t.id));
  const reviewed=updateTask(plan,{...task,review:"error",completedOn:task.end});
  assert.equal(analytics(reviewed).quality.rate,100);
  const saved=reviewed.tasks.find(t=>t.id===task.id);
  const reopened=updateTask(reviewed,{...saved,status:"In progress"});
  assert.equal(analytics(reopened).quality.rate,null);
  assert.equal(reopened.tasks.find(t=>t.id===task.id).completedOn,undefined);
  assert.throws(()=>updateTask(plan,{...task,review:"unknown"}));
  assert.throws(()=>updateTask(plan,{...task,completedOn:"2026-02-31"}));
});
