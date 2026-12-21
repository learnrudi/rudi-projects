import test from "node:test";
import assert from "node:assert/strict";
import {build} from "../scripts/package.mjs";
import {createPlan,encodePlan} from "../src/plan.mjs";

function example(){
  const plan=createPlan("Unlisted name","2027-04");
  plan.team.push({type:"human",name:"Internal contact"});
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
  assert.ok(html.includes("--tone:#254bad"));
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
