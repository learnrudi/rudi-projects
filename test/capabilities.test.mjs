import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {analytics,editRecord,withCapabilities,encodePlan,decodePlan,validatePlan,putMember} from "../src/plan.mjs";
import {workspace} from "../src/workspace.mjs";
import {execute} from "../src/mcp.mjs";
import {scheduledWeek} from "../src/weekly.mjs";
import {examplePlans} from "../scripts/examples.mjs";

const reopen=plan=>decodePlan(encodePlan(plan,"test")).plan;
test("social campaign can run with tasks and deliverables alone through the local workspace",t=>{
  const root=mkdtempSync(join(tmpdir(),"campaign-tools-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const run=workspace(root),id="social";
  let saved=execute(run,"create",{id,name:"Social",month:"2027-02",type:"campaign",domain:"Marketing",capabilities:["deliverables"]});
  const save=(action,args)=>saved=execute(run,action,{id,revision:saved.revision,...args});
  save("task",{task:{name:"Review copy",start:"2027-02-01"}});
  save("deliverable",{deliverable:{name:"Posts"}});
  const {plan}=workspace(root)("read",{id});
  assert.equal(plan.domain,"Marketing");
  assert.equal(plan.tasks.length,1);
  assert.equal(plan.deliverables[0].name,"Posts");
  assert.equal(plan.prospects,undefined);
  assert.equal(plan.sequences,undefined);
  assert.equal(analytics(plan).total,1);
  assert.throws(()=>run("pipeline",{id}),/unavailable/);
  save("brief",{capabilities:["outreach","deliverables"]});
  save("prospect",{prospect:{name:"Alex",company:"Sample"}});
  assert.equal(run("analytics",{id}).prospects,1);
  assert.equal(run("analytics",{id}).total,1);
  save("brief",{capabilities:["deliverables"]});
  assert.throws(()=>run("prospects",{id}),/unavailable/);
  assert.throws(()=>save("prospect",{prospect:{name:"Alex",company:"Sample"}}),/Wrong plan type/);
  assert.equal(run("analytics",{id}).prospects,undefined);
  save("brief",{capabilities:["outreach"]});
  assert.equal(run("report",{id}).deliverables.length,0);
  assert.equal(run("analytics",{id}).prospects,1);
});
test("legacy plans retain tabs, records and role cadence across opt-in and reload",()=>{
  const [project,campaign,role]=examplePlans();
  for(const original of [project,campaign,role]){
    const before=reopen(original);
    assert.equal(before.capabilities,undefined);
    assert.equal(before.domain,undefined);
    const both=reopen(withCapabilities(before,["deliverables","outreach"]));
    assert.deepEqual(both.tasks,before.tasks);
    if(before.tabs)assert.deepEqual(both.tabs.slice(0,before.tabs.length),before.tabs);
    assert.equal(analytics(both).prospects,before.prospects?.length??0);
    if(before.type==="role")assert.deepEqual(scheduledWeek(both,"2027-02-15").tasks,scheduledWeek(before,"2027-02-15").tasks);
    const disabled=reopen(withCapabilities(both,["deliverables"]));
    assert.equal(analytics(disabled).stages,undefined);
    const again=reopen(withCapabilities(disabled,["deliverables","outreach"]));
    assert.deepEqual(again,both);
  }
  const combined=withCapabilities(campaign,["deliverables","outreach"]);
  const person=campaign.team[0];
  let next=editRecord(combined,"deliverable",{name:"Launch",owner:person.name});
  next=editRecord(next,"prospect",{name:"Example",company:"Example",owner:person.name});
  next=putMember(withCapabilities(next,["deliverables"]),{...person,name:"Renamed"},person.name);
  assert.equal(next.deliverables.at(-1).owner,"Renamed");
  assert.equal(next.prospects.at(-1).owner,"Renamed");
  for(const capabilities of [[],["deliverables","deliverables"],["social"],"outreach",null])
    assert.throws(()=>withCapabilities(campaign,capabilities),/tools/);
  assert.throws(()=>withCapabilities(role,["outreach"]),/tools/);
  assert.throws(()=>validatePlan({...role,domain:"x".repeat(81)}),/domain/);
});
