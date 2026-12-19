import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,decodePlan,encodePlan,validatePlan} from "../src/plan.mjs";

const restore = plan => decodePlan(encodePlan(plan,"example")).plan;

test("a campaign keeps hidden records and its own tab order across a save",()=>{
  const campaign=createPlan("Pilot","2027-01","campaign");
  campaign.prospects.push({id:"lead",name:"A",company:"Example"});
  const tabs=["analytics","sequences","pipeline","prospects"].map(id=>({id,visible:id!=="prospects"}));
  const saved=restore({...campaign,tabs});
  assert.deepEqual(saved.tabs,tabs);
  assert.equal(saved.prospects[0].id,"lead");
  assert.equal(restore(campaign).tabs,undefined);
});

test("custom tabs keep editable items and notes in both plan types",()=>{
  for(const type of ["project","campaign"]){
    const plan=createPlan("Pilot","2027-01",type);
    const tab={id:"custom-launch",name:"Releases",visible:true,
      items:[{name:"Pilot",notes:"Review\n</script>",done:false}]};
    const tabs=[tab,...(type==="campaign"?["prospects","sequences","pipeline","analytics"]:
      ["deliverables","analytics"]).map(id=>({id,visible:false}))];
    assert.deepEqual(restore({...plan,tabs}).tabs,tabs);
  }
});

test("tab configuration rejects duplicate IDs, reserved labels and invalid entries",()=>{
  const plan=createPlan("Pilot","2027-01");
  const base=[{id:"deliverables",visible:false},{id:"analytics",visible:false}];
  const tab={id:"custom-a",name:"Design",visible:true,items:[]};
  for(const change of [
    {name:"Other"},{id:"custom-b",name:" design "},{id:"custom-b",name:"TASKS"},
    {id:"custom-b",name:"Analytics"},{id:"overview"},{id:"prospects"},{visible:"true"},
    {items:[{name:"A",notes:"",done:1}]},{id:"custom-<tag>"}]){
    assert.throws(()=>validatePlan({...plan,tabs:[...base,tab,{...tab,...change}]}),/tab/i);
  }
  assert.throws(()=>validatePlan({...plan,tabs:[]}),/tab/i);
});

test("shared tab settings survive a brief edit and stay out of a reviewed schedule", async t=>{
  const {mkdtempSync,rmSync}=await import("node:fs");
  const {join}=await import("node:path");
  const {tmpdir}=await import("node:os");
  const {workspace}=await import("../src/workspace.mjs");
  const {build}=await import("../scripts/package.mjs");
  const folder=mkdtempSync(join(tmpdir(),"plan-tabs-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const run=workspace(folder,{}),id="test";
  const original=run("create",{id,name:"Example",month:"2027-01",type:"project"});
  const tabs=[{id:"deliverables",visible:false},{id:"analytics",visible:true},
    {id:"custom-one",name:"Private list",visible:true,items:[{name:"Private item",notes:"Private note",done:true}]}];
  const saved=run("replace",{id,revision:original.revision,plan:{...original.plan,tabs}});
  assert.throws(()=>run("replace",{id,revision:original.revision,plan:original.plan}),/changed/);
  const brief=run("brief",{id,revision:saved.revision,objective:"Revised"});
  run("task",{id,revision:brief.revision,task:{name:"Review",start:"2027-01-02"}});
  const {plan}=run("read",{id});
  assert.deepEqual(plan.tabs,tabs);
  const snapshot=encodePlan(plan,id);
  const profile={client:"Example",title:"Demo",period:"Q1",updated:"2027-01-01",
    activities:[{id:plan.tasks[0].id,kind:"work",title:"Review",group:"First",team:"Team"}]};
  assert.doesNotMatch(build({snapshot,profile}),/Private list|Private item|Private note/);
  assert.match(build({mode:"editor",snapshot}),/Private note/);
});
