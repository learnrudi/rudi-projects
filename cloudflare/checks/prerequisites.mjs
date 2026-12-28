// Hosted pages cannot read other projects. They keep saved links intact, show one
// generic state, and send no reference to anyone except the plan's owner.
import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner} from "../workspace-fixture.mjs";
import {portalFixture} from "../portal-fixture.mjs";
import {visibleDocument} from "../permissions.mjs";
import {renderView} from "../portal-view.mjs";
import {createPlan,decodePlan,encodePlan,validatePlan} from "../../src/plan.mjs";
import {taskReport} from "../../src/task-manager.mjs";

const member="one@example.org",guest="partner@outside.example";
const folder="0b9f7a52-6f0e-4c39-9d1b-2f1f3f0c1a77";
const ref=task=>({workspace:folder,project:"secret-permit",task});
const work=(id,extra={})=>({id,kind:"work",status:"Planned",start:"2027-02-08",end:"2027-02-12",needs:[],
  notes:"",name:"Task "+id,group:"Build",assignee:"",lead:"",...extra});
const sample=()=>validatePlan({...createPlan("Harbor pilot","2027-02"),team:[{type:"human",name:"Lee"}],
  tasks:[work("dock",{prerequisites:[ref("grant"),ref("survey")]}),work("footing",{parentId:"dock"}),work("timber",{start:"2027-02-09"})]});
// A saved link is three IDs. An owner, a name or a way in would have to come from somewhere else.
const secrets=/secret-permit|0b9f7a52|"grant"|"survey"|"prerequisites"|Mira Sol|"owner":"/;
const snapshot=async res=>decodePlan((await res.text()).split('id="baseline">')[1].split("</script>")[0]);

async function hostedPlan(t,options){
  const site=await fixture(undefined,options);
  t.after(site.dispose);
  const api=(actor,action,data={})=>site.send("/workspace/api",actor,{action,...data});
  const plan=sample();
  const {slug}=await (await api(owner,"save",{plan})).json();
  const path="/workspace/plans/"+slug;
  const join=async(email,role)=>{
    const {code}=await (await api(owner,"invite",{slug,email,role})).json();
    assert.equal((await api(email,"accept",{code})).status,200);
  };
  const stored=async()=>JSON.parse((await site.db.prepare("SELECT document FROM projects WHERE slug=?").bind(slug).first()).document);
  return {...site,api,plan,slug,path,join,stored};
}

test("a projection for anyone but the owner replaces references with one generic mark",()=>{
  const document=JSON.stringify(sample());
  for(const tabs of [["tasks"],["gantt"],["overview","team","gantt","tasks","deliverables","analytics","library"]]){
    const text=visibleDocument(document,tabs),plan=JSON.parse(text);
    assert.doesNotMatch(text,secrets);
    assert.deepEqual(plan.tasks.map(t=>t.hiddenPrerequisites),[true,undefined,undefined]);
    assert.deepEqual(validatePlan(plan).tasks[0].hiddenPrerequisites,true);
    const report=taskReport(validatePlan(plan));
    assert.deepEqual(report.tasks.map(t=>t.ready),[false,false,true]);
    assert.deepEqual(report.tasks[0].prerequisites,[{state:"Unavailable",met:false}]);
  }
  assert.doesNotMatch(visibleDocument(document,["overview"]),/rerequisites/);
});

test("a contributor's save keeps links they cannot see, and cannot add, move or delete one",async t=>{
  const {send,path,join,stored,plan}=await hostedPlan(t);
  await join(member,"contributor");
  const page=await send(path,member);
  const html=await page.clone().text();
  assert.doesNotMatch(html.split('id="baseline">')[1].split("</script>")[0],secrets);
  let {plan:copy,edition}=await snapshot(page);
  const save=async(change,status=200)=>{
    const next=structuredClone(copy);
    change(next);
    const result=await send(path,member,{plan:next,revision:edition});
    assert.equal(result.status,status);
    if(status===200)({plan:copy,edition}=await snapshot(await send(path,member)));
  };
  await save(next=>{next.tasks[0].name="Build the dock"});
  assert.deepEqual((await stored()).tasks[0].prerequisites,plan.tasks[0].prerequisites);
  // Dropping the mark, or forging a reference, changes nothing about the link.
  await save(next=>{delete next.tasks[0].hiddenPrerequisites;next.tasks[2].prerequisites=[ref("grant")];next.tasks[1].hiddenPrerequisites=true});
  const after=await stored();
  assert.deepEqual(after.tasks.map(t=>t.prerequisites),[plan.tasks[0].prerequisites,undefined,undefined]);
  assert.doesNotMatch(JSON.stringify(after),/hiddenPrerequisites/);
  await save(next=>{next.tasks.push({...next.tasks[0],id:"copy",name:"Second dock"})});
  assert.equal(Object.hasOwn((await stored()).tasks.at(-1),"prerequisites"),false);
  // Deleting the task would remove a link this person may not know about.
  await save(next=>{next.tasks=next.tasks.filter(t=>t.id!=="dock"&&t.id!=="footing")},403);
  await save(next=>{next.tasks=next.tasks.filter(t=>t.id!=="timber")});
  assert.deepEqual((await stored()).tasks[0].prerequisites,plan.tasks[0].prerequisites);
});

test("a hosted plan keeps only the IDs of a link and has no address that opens its source",async t=>{
  const {api,send,path,join,stored,plan}=await hostedPlan(t);
  await join(member,"contributor");
  const {tasks}=structuredClone(plan);
  Object.assign(tasks[0].prerequisites[0],{owner:"Mira Sol",name:"Grant the permit",state:"Complete",met:true});
  const {slug}=await (await api(owner,"save",{plan:{...plan,name:"Second harbor",tasks}})).json();
  const copy=await (await send("/workspace/plans/"+slug)).text();
  assert.doesNotMatch(copy.split('id="baseline">')[1].split("</script>")[0],/Mira Sol|Grant the permit|Complete/);
  assert.deepEqual((await stored()).tasks[0].prerequisites,plan.tasks[0].prerequisites);
  for(const actor of [owner,member])for(const route of ["/source/"+Object.values(ref("grant")).join("/"),"/prerequisites","/prerequisites/projects"]){
    const response=await send(path+route,actor);
    assert.ok(response.status>=400,actor+" "+route+" "+response.status);
    assert.equal(response.headers.get("location"),null);
    assert.doesNotMatch(await response.text(),secrets);
  }
});

test("the owner's save cannot change a link the host cannot check, and Undo restores a deleted task",async t=>{
  const {send,path,plan,stored}=await hostedPlan(t);
  const open=async()=>snapshot(await send(path));
  let {plan:copy,edition}=await open();
  assert.deepEqual(copy.tasks,plan.tasks);
  const save=async next=>{
    const result=await send(path,owner,{plan:next,revision:edition});
    assert.equal(result.status,200);
    ({plan:copy,edition}=await open());
  };
  const stripped=copy.tasks.map(({prerequisites,...task})=>task);
  await save({...copy,objective:"Edited by an older page",tasks:stripped});
  assert.deepEqual((await stored()).tasks[0].prerequisites,plan.tasks[0].prerequisites);
  await save({...copy,tasks:copy.tasks.map(t=>t.id==="timber"?{...t,prerequisites:[ref("grant")]}:t)});
  assert.equal(copy.tasks[2].prerequisites,undefined);
  const before=copy;
  await save({...copy,tasks:copy.tasks.filter(t=>t.id==="timber")});
  assert.equal(copy.tasks.length,1);
  await save(before);
  assert.deepEqual(copy.tasks[0].prerequisites,plan.tasks[0].prerequisites);
});

test("viewers, guests, previews and the activity log carry no reference",async t=>{
  const {send,path,slug,join,api}=await hostedPlan(t,{shared:"guest"});
  await join(member,"viewer");
  const {viewers}=await (await send(path+"/permissions")).json();
  const {code}=await (await api(owner,"invite",{slug,email:guest,role:"viewer"})).json();
  const guests=(url,body)=>send(url,guest,body,undefined,"guest");
  assert.equal((await guests("/shared/api",{action:"accept",code})).status,200);
  const access=await (await send(path+"/permissions")).json();
  const {id,revision,email}=access.viewers.find(row=>row.email===guest);
  assert.equal((await send(path+"/permissions",owner,{id,revision,email,projectRevision:access.projectRevision,
    tabs:["overview","tasks"],member:null})).status,200);
  const body=async response=>{
    assert.equal(response.status,200);
    return (await response.text()).split('id="baseline">').at(-1).split("</script>")[0];
  };
  // Consume each simulated response before the next Worker request.
  for(const request of [()=>send(path,member),()=>send(path+"/preview/"+viewers[0].id),()=>guests("/shared/plans/"+slug)]){
    const text=await body(await request());
    assert.match(text,/"hiddenPrerequisites":true/);
    assert.doesNotMatch(text,secrets);
  }
  const {plan,edition}=await snapshot(await send(path));
  assert.equal((await send(path,owner,{plan:{...plan,objective:"Changed"},revision:edition})).status,200);
  for(const url of [path+"/activity"])assert.doesNotMatch(await (await send(url)).text(),secrets);
  for(const actor of [owner,member])assert.doesNotMatch(await (await api(actor,"list")).text(),secrets);
  await api(owner,"save",{plan:createPlan("Second plan","2027-02")});
  const portfolio=await send("/workspace/portfolio");
  assert.equal(portfolio.status,200);
  assert.doesNotMatch((await portfolio.text()).split('id="schedule-data">')[1].split("</script>")[0],/rerequisite|secret-permit|0b9f7a52/);
});

test("the hosted Task Manager never treats linked work as ready and refuses to advance it",async t=>{
  const {send,db,api,slug,stored}=await hostedPlan(t,{manager:true});
  const {plans}=await (await api(owner,"list")).json();
  const {planId}=plans.find(row=>row.slug===slug);
  const path="/workspace/task-manager/"+planId;
  await db.prepare("INSERT INTO plan_sources VALUES(?,?,1)").bind(planId,"git:work").run();
  const report=await (await send(path)).json();
  assert.doesNotMatch(JSON.stringify(report),/secret-permit|0b9f7a52/);
  assert.deepEqual(report.attention.ready,["timber"]);
  const post=(taskId,status,eventId)=>send(path,owner,{revision:report.revision,taskId,source:"git:work",eventId,summary:"Merged",status});
  for(const taskId of ["dock","footing"])for(const status of ["In progress","Done"])
    assert.equal((await post(taskId,status,taskId+status.length)).status,409);
  assert.equal((await post("footing","Blocked","blocked")).status,200);
  assert.deepEqual((await stored()).tasks[0].prerequisites.length,2);
});

test("a client portal shows approved rows without the link or a false next step",async t=>{
  const levels=Object.fromEntries(["overview","team","gantt","tasks","library"].map(key=>[key,"view"]));
  const review={tabs:levels,title:"Harbor",period:"Pilot",first:"2027-02-01",last:"2027-04-30",groups:["Build"],meetings:[],
    rows:["dock","footing","timber"].map(id=>({id,kind:"work",title:"Reviewed "+id,group:0,team:""})),workspace:{team:[],documents:[]}};
  const show=(plan,tabs=Object.keys(levels))=>JSON.parse(renderView({review,meetings:[],page:"~REVIEWED_DATA~"},{document:JSON.stringify(plan)},false,tabs));
  const plan=sample(),linked=show(plan);
  assert.doesNotMatch(JSON.stringify(linked),/secret-permit|0b9f7a52|rerequisite|Unavailable|on hold|\/source\//);
  assert.equal(linked.next,"timber");
  const plain={...plan,tasks:plan.tasks.map(({prerequisites,...task})=>task)};
  assert.deepEqual({...linked,next:undefined},{...show(plain),next:undefined});
  assert.equal(Object.hasOwn(show(plain),"next"),false);
  assert.equal(Object.hasOwn(show(plan,["overview"]),"next"),false);
  const {send,editor,db,slug,dispose}=await portalFixture();
  t.after(dispose);
  const {plan:current,edition}=await snapshot(await send(editor));
  const document=JSON.parse((await db.prepare("SELECT document FROM projects WHERE slug=?").bind(slug).first()).document);
  document.tasks[0].prerequisites=[ref("grant")];
  await db.prepare("UPDATE projects SET document=? WHERE slug=?").bind(JSON.stringify(document),slug).run();
  assert.equal((await send(editor,undefined,{plan:{...current,objective:"Edited"},revision:edition})).status,200);
  assert.deepEqual((await snapshot(await send(editor))).plan.tasks[0].prerequisites,[ref("grant")]);
});
