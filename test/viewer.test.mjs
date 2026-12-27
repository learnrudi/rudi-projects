import test from "node:test";
import assert from "node:assert/strict";
import {build} from "../scripts/package.mjs";
import {createPlan,encodePlan} from "../src/plan.mjs";

function example(){
  const plan=createPlan("Unlisted name","2027-04");
  plan.team.unshift({type:"human",name:"Internal contact"});
  plan.tasks.push({id:"a",name:"Private draft",notes:"Confidential material",
    lead:"Private team",assignee:"Internal contact",kind:"work",status:"In progress",group:"Private phase",
    start:"2027-04-03",end:"2027-04-08",needs:[]});
  const profile={client:"Example team",title:"Demo",updated:"2027-03-18",period:"Q2",
    activities:[{id:"a",kind:"work",title:"Reviewed task",group:"Research",team:"Program team"}]};
  return {plan,profile};
}

test("reviewed plan produces a standalone view with no private fields or editing tools",()=>{
  const {plan,profile}=example();
  const html=build({snapshot:encodePlan(plan,"sample"),profile});
  assert.equal(html.includes('id="saveCopy"'),false,"The editable master was returned for a viewer export");
  assert.doesNotMatch(html,/Unlisted name|Internal contact|Confidential material|Private (team|draft|phase)|localStorage|contenteditable/i);
  assert.match(html,/Reviewed task/);
  assert.match(html,/2027-04-03/);
  assert.match(html,/In progress/);
  assert.match(html,/aria-expanded/);
  assert.match(html,/2027-06-30/);
  assert.ok(build().includes('id="saveCopy"'));
});

test("brand and phase colors come from the profile and untrusted markup stays text",()=>{
  const {plan,profile}=example();
  profile.accent="#097956";
  profile.colors=["#254bad"];
  profile.title="Example </script><img src=x>";
  const snapshot=encodePlan(plan,"sample");
  const html=build({snapshot,profile});
  assert.ok(html.includes("--blue:#097956"),"Missing theme accent");
  assert.ok(html.includes("--phase-0:#254bad"));
  assert.ok(!html.includes("</script><img"));
  profile.accent="red;background:url(https://example.org/)";
  assert.throws(()=>build({snapshot,profile}),/color/);
});
test("retain an earlier estimate only while the reviewed quarter segment matches",()=>{
  const {plan,profile}=example();
  const row=plan.tasks[0];
  row.kind=profile.activities[0].kind="estimate";
  row.start="2027-04-01";
  profile.activities[0].earlier={start:"2027-03-26",through:row.end};
  const page=()=>build({snapshot:encodePlan(plan,"sample"),profile});
  assert.ok(page().includes("2027-03-26"),"Original estimate missing");
  row.end="2027-04-11";
  assert.ok(!page().includes("2027-03-26"));
  profile.activities[0].id="missing";
  assert.throws(page,/selected activities/);
});
test("a private snapshot can reopen in the editable application, distinct from the viewer",()=>{
  const {plan}=example();
  const snapshot=encodePlan(plan,"sample");
  const html=build({snapshot,mode:"editor"});
  assert.ok(html.includes('id="saveCopy"'));
  assert.equal(html.match(/id="baseline">([^<]*)<\/script>/)[1],snapshot);
  assert.throws(()=>build({snapshot,mode:"typo"}));
});

test("only reviewed names, roles, links and branding reach the optional viewer workspace",()=>{
  const {plan,profile}=example();
  plan.team[0].role="Coordination";
  plan.team.push({type:"agent",name:"Private agent",role:"Tracking"});
  plan.library={folders:[],items:[{id:"x",title:"Private document",url:"https://example.org/private"}]};
  plan.branding={name:"Internal studio",header:"#112233",foreground:"#ffffff",accent:"#334455"};
  const snapshot=encodePlan(plan,"sample");
  const page=()=>build({snapshot,profile});
  assert.doesNotMatch(page(),/Private document|example.org\/private|Internal studio/);
  const team=[{name:"Internal contact",role:"Coordination",notes:"More secrets"}];
  profile.workspace={branding:true,team,documents:[{title:"Agenda",url:"https://example.org/review"}]};
  assert.match(page(),/Internal studio/);
  assert.match(page(),/Internal contact/);
  assert.match(page(),/example.org\/review/);
  assert.doesNotMatch(page(),/Private agent|More secrets|example.org\/private|Private document/);
  for(const bad of [[...team,...team],[{...team[0],role:"Reassigned"}],[plan.team[1]],[{name:"Other",role:"Guest"}]]){
    profile.workspace.team=bad;
    assert.throws(page,/team/i);
  }
  profile.workspace={documents:[{title:"Unsafe",url:"javascript:alert(1)"}]};
  assert.throws(page);
});

test("one shared view ships without private editor capabilities",()=>{
  const {plan,profile}=example();
  profile.workspace={};
  const snapshot=encodePlan(plan,"sample");
  const editor=build({mode:"editor",snapshot});
  const guest=build({snapshot,profile});
  for(const id of ["workspaceTabs","overviewTab","teamTab","ganttTab","listTab","libraryTab","schedule","rows","panel"])
    for(const html of [editor,guest])assert.ok(html.includes('id="'+id+'"'),id);
  for(const fn of ["renderTask","renderGroup","drawTeam","drawOverview","drawProjectOverview","drawLibrary","selectSection"])
    for(const html of [editor,guest])assert.ok(html.includes("function "+fn+"("),fn);
  assert.doesNotMatch(guest,/id="(?:addTask|moreActions|addSection|baseline|undo)"|function (?:commit|editor|enableDragging|saveShared|saveCopy|overviewEditActions|overviewManager|taskReport)\(|localStorage|<form|<input/);
  assert.match(guest,/script-src 'sha256-/);
});

test("a reviewed profile can narrow the static audience but cannot add write access",()=>{
  const {plan,profile}=example();
  plan.team[0].role="Program lead";
  const snapshot=encodePlan(plan,"sample");
  const team=[plan.team[0]],documents=[{title:"Only in library",url:"https://example.org/secret"}];
  profile.objective="Only in overview";
  const render=tabs=>build({snapshot,profile:{...profile,workspace:{team,documents,tabs}}});
  const onlyTasks=render({tasks:"view"});
  assert.doesNotMatch(onlyTasks,/Internal contact|Program lead|Only in library|example.org\/secret|Only in overview/);
  assert.match(onlyTasks,/Reviewed task/);
  assert.doesNotMatch(render({team:"view"}),/Reviewed task|Program team|Only in overview|example.org\/secret/);
  for(const invalid of [{},{gantt:"edit"},{tasks:true},{bogus:"view"},{tasks:"hidden"},null,[]])
    assert.throws(()=>render(invalid));
});

test("navigation requires a current validated read and never turns a mutation into access",async()=>{
  const {decisionNavigation,navigation}=await import("../src/visibility.mjs");
  const tabs={overview:"view",team:"hidden",gantt:"view",tasks:"edit",analytics:"hidden",library:"hidden",deliverables:"view"};
  const decision={version:1,decision:"allow",access:{tabs}};
  assert.deepEqual(decisionNavigation(decision,()=>true),["overview","gantt","list","deliverables"]);
  assert.deepEqual(decisionNavigation(decision,()=>false),[]);
  for(const bad of [{decision:"deny"},{version:2},{access:null},{access:{tabs:{tasks:"edit"}}}])
    assert.deepEqual(decisionNavigation({...decision,...bad},()=>true),[]);
  assert.deepEqual(navigation({...tabs,library:"read"}),[]);
});
test("standalone, Cloud and reviewed pages bundle the same controls and design system",async()=>{
  const {readFileSync}=await import("node:fs");
  const {plan,profile}=example();
  const editor=build(),guest=build({snapshot:encodePlan(plan,"demo"),profile});
  const {page}=await import("../src/shell.mjs");
  const connected=page({connected:true});
  for(const file of ["surface.mjs","timeline.mjs","view-controls.mjs","layout.css","branding.css","design-system.css"]){
    const source=readFileSync(new URL("../src/"+file,import.meta.url),"utf8");
    assert.ok([editor,guest,connected].every(html=>html.includes(source)),file);
  }
  const js=guest.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const {createHash}=await import("node:crypto");
  assert.ok(guest.includes("sha256-"+createHash("sha256").update(js).digest("base64")));
});

test("team group labels require separate approval and current team access",()=>{
  const {plan,profile}=example();
  const person=plan.team[0];
  person.role="Planner";
  person.teamGroup="Delivery unit";
  const {name,role,teamGroup}=person;
  const render=()=>build({snapshot:encodePlan(plan,"sample"),profile});
  profile.workspace={team:[{name,role}]};
  assert.doesNotMatch(render(),/Delivery unit/);
  profile.workspace.team[0].teamGroup=teamGroup;
  assert.match(render(),/Delivery unit/);
  profile.workspace.tabs={overview:"view"};
  assert.doesNotMatch(render(),/Delivery unit|Internal contact/);
  profile.workspace.team[0].teamGroup="Unapproved";
  assert.throws(render,/team group/);
  person.teamGroup="a".repeat(81);
  assert.throws(render,/team group/);
});
