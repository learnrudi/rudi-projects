import {strict as assert} from "node:assert";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {examplePlans} from "../scripts/examples.mjs";
import {build} from "../scripts/package.mjs";
import {execute} from "../src/mcp.mjs";
import {analytics,createPlan,decodePlan,defaultTabs,editSection,encodePlan,validatePlan} from "../src/plan.mjs";
import {page} from "../src/shell.mjs";
import {workspace} from "../src/workspace.mjs";

test("the starter contains three usable examples with supervised, assigned work",()=>{
  const html=build();
  const plans=JSON.parse(html.match(/id="exampleData">([^<]+)<\/script>/)[1]);
  assert.deepEqual(plans,examplePlans());
  assert.deepEqual(plans.map(p=>p.type),["project","campaign","role"]);
  for(const p of plans){
    assert.ok(html.includes('href="?example='+p.type+'"'));
    assert.deepEqual(decodePlan(encodePlan(p,"sample")).plan,p);
    assert.ok(p.library.items.length>0 && p.tasks.length>0);
    for(const t of p.tasks){
      assert.ok(!t.lead && p.team.some(m=>m.name===t.assignee && m.role));
      assert.ok(t.needs.every(id=>p.tasks.find(dep=>dep.id===id).end<t.start));
    }
    for(const m of p.team.filter(member=>member.type==="agent"))
      assert.ok(m.supervisor && m.skills && !m.connectors && p.connections?.connectors && p.connections.sources && m.context && m.permissions);
  }
  const [project,campaign,role]=plans;
  assert.ok(project.tasks.some(t=>t.needs.length && t.kind==="decision"));
  assert.ok(campaign.prospects.some(p=>p.opening===role.name && p.stage==="Demo booked"));
  assert.ok(campaign.sequences.every(s=>campaign.prospects.some(p=>p.id===s.prospectId)));
  assert.ok(role.tasks.every(t=>t.sources));
  const checks=role.tasks.filter(t=>t.assignee==="Triage Agent");
  assert.equal(new Set(checks.map(t=>t.start)).size,checks.length);
  assert.equal(checks.filter(t=>t.start<"2027-01-18").length,5);
  assert.ok(checks.some(t=>t.start==="2027-02-15"&&t.status==="Planned"));
  assert.equal(analytics(role).states["In review"],1);
  assert.equal(analytics(role).tasks.Blocked,1);
  assert.deepEqual(defaultTabs("role").map(t=>t.id),["deliverables","analytics","library"]);
});

test("example records stay out of shared editors, saved snapshots and hosted surfaces",()=>{
  const snapshot=encodePlan(createPlan("Private","2027-01"),"private");
  const connected=page({connected:true}),reviewed=page({reviewed:{workspace:{}}});
  for(const html of [page(),build({mode:"editor",snapshot}),connected,reviewed])
    assert.doesNotMatch(html,/id="exampleData"|Cedar Bay Supply|id="exampleNav"|<a href="\?example=/);
  for(const html of [connected,reviewed])assert.doesNotMatch(html,/drawRoleBrief|startRole|sourceCell/);
});

test("a role round trips through the local operator with guarded sources and multiline descriptions",t=>{
  const dir=mkdtempSync(join(tmpdir(),"role-example-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=workspace(dir,{});
  const call=(action,args={})=>execute(run,action,{id:"inbox",...args});
  const strategy="Review requests.\n"+"Escalate exceptions. ".repeat(40).trim();
  const role=call("create",{name:"Support",type:"role",month:"2027-01",strategy});
  const task=call("task",{revision:role.revision,task:{name:"Triage",start:"2027-01-04",sources:"Queue"}});
  const saved=call("deliverable",{revision:task.revision,deliverable:{name:"Log",status:"In review"}});
  const {plan}=call("read");
  assert.equal(plan.strategy,strategy);
  assert.equal(plan.tasks[0].sources,"Queue");
  assert.equal(call("analytics").states["In review"],1);
  assert.throws(()=>call("prospects"),/unavailable/);
  assert.throws(()=>call("brief",{revision:saved.revision,strategy:"a".repeat(5001)}),/job description/);
  assert.throws(()=>call("task",{revision:saved.revision,task:{id:plan.tasks[0].id,sources:"a".repeat(601)}}),/data sources/);
  assert.equal(call("read").revision,saved.revision);
  assert.throws(()=>validatePlan({...plan,type:"project",strategy:""}),/sources require an operation/);
  assert.throws(()=>validatePlan({...plan,prospects:[]}),/Wrong plan type/);
  assert.throws(()=>createPlan("Unknown","2027-01","team"),/Unknown plan type/);
});

test("section and folder names stay distinct when renaming or saving typed Library items",()=>{
  const [project]=examplePlans();
  const url="https://example.org/agenda";
  const section=project.tasks[0].group;
  const folderDoc={id:"a",title:"Checklist",folder:section,type:"Guide",url};
  const sectionDoc={id:"b",title:"Agenda",section,url};
  const library={folders:[section],items:[folderDoc,sectionDoc]};
  const plan=validatePlan({...project,library});
  const next=editSection(plan,"New name",section);
  const docs=decodePlan(encodePlan(next,"new")).plan.library.items;
  assert.deepEqual(docs[0],folderDoc);
  assert.equal(docs[1].section,"New name");
  assert.equal(plan.library.items[1].section,section);
  for(const invalid of [{section:"Unknown"},{section,folder:section},{type:"a".repeat(37)},{url:"javascript:void(0)"}])
    assert.throws(()=>validatePlan({...project,library:{...library,items:[{...sectionDoc,...invalid}]}}));
});
