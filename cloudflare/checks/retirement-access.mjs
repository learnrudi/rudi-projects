import assert from "node:assert/strict";
import test from "node:test";
import {fixture,owner} from "../workspace-fixture.mjs";
import {createPlan,changeRetirement,editSection} from "../../src/plan.mjs";
import {saveTask} from "../../src/initiative-actions.mjs";
import {readSeriesLimits,roleWindow,scheduledWeek,scheduleSeries} from "../../src/weekly.mjs";

const member="one@example.org";
const reason={retireReason:"Private reason",retiredBy:"Private author"};
const capabilities={supportsTaskPlanning:true,supportsTaskLinks:true,supportsTaskSources:true,supportsConnections:true};
function seed(){
  let plan=createPlan("Schedule","2027-02","project","Sample Owner");
  for(const name of ["Withdrawn item","Returned item","Ordinary item"])
    plan=saveTask(plan,{name,start:"2027-02-01",priority:"High"});
  const [withdrawn,returned,other]=plan.tasks;
  plan.library={folders:[],items:[{id:"guide",title:"Guide",url:"https://example.org/guide"}],
    taskLinks:[{taskId:withdrawn.id,documentId:"guide"}]};
  plan=changeRetirement(plan,withdrawn.id,{...reason,replacementId:other.id});
  plan=changeRetirement(plan,returned.id,reason);
  return changeRetirement(plan,returned.id,{restore:true});
}
async function setup(t,plan=seed()){
  const {send,db,dispose}=await fixture();
  t.after(dispose);
  const api=(who,action,data)=>send("/workspace/api",who,{action,...data});
  const {slug}=await (await api(owner,"save",{plan})).json();
  const path="/workspace/plans/"+slug;
  const {code}=await (await api(owner,"invite",{slug,email:member,role:"viewer"})).json();
  assert.equal((await api(member,"accept",{code})).status,200);
  async function grant(role,...tabs){
    const {projectRevision,allowed,viewers:[{id,email,revision}]}=await (await send(path+"/permissions")).json();
    const response=await send(path+"/permissions",owner,{projectRevision,id,email,revision,member:null,
      tabs,policy:{role,first:tabs[0]}});
    assert.equal(response.status,200);
    const preview=path+"/preview/"+id;
    return [preview,preview+"/draft/"+allowed.map(key=>Number(tabs.includes(key))).join("")];
  }
  async function read(who=owner,url=path){
    const response=await send(url,who);
    assert.equal(response.status,200);
    const html=await response.text();
    if(who!==owner||url!==path)assert.doesNotMatch(html,/Withdrawn item|Private reason|Private author/);
    const result=JSON.parse(html.split('id="baseline">')[1].split("</script>")[0]);
    result.allowCopy=readSeriesLimits(result.plan,/data-series-limits="([^"]*)"/.exec(html)?.[1]);
    return result;
  }
  async function write(who,{edition,plan},flags=capabilities){
    return (await send(path,who,{revision:edition,plan,...flags})).status;
  }
  const revoke=()=>db.prepare("UPDATE members SET enabled=0 WHERE project=? AND email=?").bind(slug,member).run();
  return {read,write,grant,revoke};
}
function checkShared({plan},hidden){
  assert.deepEqual(plan.tasks.map(t=>t.name),["Returned item","Ordinary item"]);
  assert.equal(JSON.stringify(plan).includes(hidden.id),false);
  assert.equal(plan.tasks.some(t=>t.retired||t.retirementHistory),false);
}

test("retirement stays private in saved previews and member pages across all four work views",async t=>{
  const {read,grant,write}=await setup(t);
  const {plan:{tasks:[hidden]}}=await read();
  for(const tab of ["board","calendar","tasks","gantt"]){
    const urls=await grant("viewer",tab,"library");
    for(const url of urls)checkShared(await read(owner,url),hidden);
    const shared=await read(member);
    checkShared(shared,hidden);
    assert.equal(await write(member,shared),403);
  }
});

test("current schedule saves preserve owner fields and older clients cannot silently discard them",async t=>{
  const {grant,read,write}=await setup(t);
  const original=await read();
  const [hidden,returned]=original.plan.tasks;
  const older={...capabilities,supportsTaskPlanning:undefined};
  const oldOwner=structuredClone(original);
  for(const task of oldOwner.plan.tasks){
    delete task.retired;
    delete task.retirementHistory;
    delete task.priority;
  }
  assert.equal(await write(owner,oldOwner,older),409);
  for(const role of ["manager","contributor"]){
    for(const tab of ["board","calendar","tasks","gantt"]){
      await grant(role,tab);
      const shared=await read(member);
      checkShared(shared,hidden);
      const old=structuredClone(shared);
      for(const task of old.plan.tasks)delete task.priority;
      const restricted=role==="contributor"&&tab==="calendar";
      assert.equal(await write(member,old,older),restricted?403:409,role+" "+tab);
      assert.equal((await read()).edition,shared.edition);
      const before=shared.plan.tasks[0].priority;
      const priority=before==="High"?"Low":"High";
      shared.plan.tasks[0].priority=priority;
      assert.equal(await write(member,shared),restricted?403:200,role+" "+tab);
      const after=await read();
      assert.deepEqual(after.plan.tasks[0],hidden);
      assert.deepEqual(after.plan.tasks[1].retirementHistory,returned.retirementHistory);
      assert.equal(after.plan.tasks[1].priority,restricted?before:priority);
      assert.deepEqual(after.plan.library,original.plan.library);
    }
  }
});

test("members cannot forge a retirement, restore a hidden ID, erase history or save after revocation",async t=>{
  const {grant,read,write,revoke}=await setup(t);
  const {plan:{tasks:[hidden,returned]}}=await read();
  for(const role of ["manager","contributor"]){
    await grant(role,"board","library");
    const shared=await read(member);
    for(const alter of [
      tasks=>{tasks[0].retired=hidden.retired},
      tasks=>{tasks[1].retirementHistory=returned.retirementHistory},
      tasks=>tasks.unshift({...hidden,retired:undefined}),
      tasks=>tasks.shift()
    ]){
      const forged=structuredClone(shared);
      alter(forged.plan.tasks);
      assert.equal(await write(member,forged),403);
      assert.equal((await read()).edition,shared.edition);
    }
  }
  const shared=await read(member);
  await revoke();
  assert.equal(await write(member,shared),403);
  assert.equal((await read()).edition,shared.edition);
});

test("manager library edits keep hidden attachments and only the owner can restore and retire again",async t=>{
  const {grant,read,write}=await setup(t);
  await grant("manager","calendar","library");
  const shared=await read(member);
  shared.plan.library.items[0].title="New guide";
  assert.equal(await write(member,shared),200);
  const saved=await read();
  const id=saved.plan.tasks[0].id;
  assert.equal(saved.plan.library.items[0].title,"New guide");
  assert.equal(saved.plan.library.taskLinks[0].taskId,id);
  const restored=changeRetirement(saved.plan,id,{restore:true});
  restored.tasks[0].name="Restored item";
  assert.equal(await write(owner,{...saved,plan:restored}),200);
  assert.equal(await write(member,shared),409);
  const seen=await read(member);
  assert.equal(seen.plan.tasks[0].id,id);
  assert.equal(seen.plan.library.taskLinks[0].taskId,id);
  assert.equal(seen.plan.tasks.some(task=>task.retirementHistory),false);
  const current=await read();
  assert.equal(current.plan.tasks[0].retirementHistory[0].reason,reason.retireReason);
  assert.equal(await write(owner,{...current,plan:changeRetirement(current.plan,id,reason)}),200);
  checkShared(await read(member),{id});
});

function recurring(){
  let plan=createPlan("Weekly work","2027-02","role","Sample Owner");
  for(const name of ["Weekly item","Ordinary item","Separate series"])
    plan=saveTask(plan,{name,start:"2027-02-01",end:"2027-02-01",priority:"High"});
  plan.library={folders:[],items:[{id:"guide",title:"Guide",url:"https://example.org/guide"}],
    taskLinks:[{taskId:plan.tasks[0].id,documentId:"guide",source:true}]};
  return scheduleSeries(plan,"tasks",plan.tasks[0].id,"weekly");
}

test("a retired date stays absent on reads, previews and unrelated priority or series edits",async t=>{
  const base=recurring(),week="2027-02-08";
  const hidden=base.tasks.find(row=>row.start===week);
  const saved=changeRetirement(base,hidden.id,reason);
  const {grant,read,write}=await setup(t,saved);
  for(const role of ["manager","contributor"]){
    const previews=await grant(role,"board","library");
    const shared=await read(member);
    for(const {plan,allowCopy} of [shared,...await Promise.all(previews.map(url=>read(owner,url)))]){
      assert.equal(JSON.stringify(plan).includes(hidden.id),false);
      assert.equal(roleWindow(plan,week,allowCopy).tasks.some(row=>row.name==="Weekly item"),false);
      assert.deepEqual(scheduledWeek(plan,week,allowCopy),plan);
      const next=scheduledWeek(plan,"2027-05-03",allowCopy);
      assert.equal(next.tasks.filter(row=>row.start==="2027-05-03"&&row.name==="Weekly item").length,1);
      assert.equal(next.library.taskLinks.length,plan.library.taskLinks.length+1);
      assert.deepEqual(scheduledWeek(next,"2027-05-03",allowCopy),next);
    }
    shared.plan=scheduledWeek(shared.plan,week,shared.allowCopy);
    shared.plan.tasks[1].priority=role==="manager"?"Low":"Urgent";
    if(role==="contributor")shared.plan=scheduleSeries(shared.plan,"tasks",base.tasks[2].id,"weekly",shared.allowCopy);
    assert.equal(await write(member,shared),200);
    const after=await read();
    assert.equal(after.plan.tasks[1].priority,shared.plan.tasks[1].priority);
    assert.deepEqual(after.plan.tasks.find(row=>row.id===hidden.id),saved.tasks.find(row=>row.id===hidden.id));
    assert.deepEqual(after.plan.library,saved.library);
  }
});

test("a retired origin cannot turn its surviving occurrences into new series",async t=>{
  const base=recurring(),future="2027-05-03";
  const saved=changeRetirement(base,base.tasks[0].id,reason);
  const {grant,read,write}=await setup(t,saved);
  const previews=await grant("contributor","tasks");
  const shared=await read(member);
  for(const {plan,allowCopy} of [shared,...await Promise.all(previews.map(url=>read(owner,url)))]){
    assert.equal(plan.tasks.some(row=>row.id===base.tasks[0].id),false);
    assert.equal(roleWindow(plan,"2027-02-08",allowCopy).tasks.filter(row=>row.name==="Weekly item").length,1);
    assert.deepEqual(scheduledWeek(plan,future,allowCopy),plan);
  }
  const old=scheduledWeek(shared.plan,future);
  assert.ok(old.tasks.length>shared.plan.tasks.length);
  assert.equal(await write(member,{...shared,plan:old}),403);
  shared.plan=scheduledWeek(shared.plan,future,shared.allowCopy);
  shared.plan.tasks[0].priority="Low";
  assert.equal(await write(member,shared),200);
  const {plan}=await read();
  assert.deepEqual(plan.tasks.map(t=>t.id),saved.tasks.map(t=>t.id));
  assert.deepEqual(plan.tasks[0],saved.tasks[0]);
  assert.equal(plan.tasks[1].priority,"Low");
});

function sectionPlan(child){
  let plan=createPlan("Sections","2027-02","project","Sample Owner");
  plan=saveTask(plan,{name:"Active parent",group:"Drafts",start:"2027-02-01"});
  const parent=plan.tasks[0];
  plan=saveTask(plan,{name:"Withdrawn item",group:"Drafts",start:"2027-02-02",...(child?{parentId:parent.id}:{})});
  plan=editSection(plan,"Final");
  plan.library={folders:[],items:[{id:"file",title:"Guide",section:"Drafts",url:"https://example.org/guide"}],
    taskLinks:[{taskId:plan.tasks[1].id,documentId:"file"}]};
  return changeRetirement(plan,plan.tasks[1].id,reason);
}

for(const child of [true,false])test("section rename retains and restores a retired "+(child?"subtask":"standalone task"),async t=>{
  const base=sectionPlan(child);
  const {grant,read,write}=await setup(t,base);
  const hidden=base.tasks[1];
  let prior="Drafts";
  for(const [role,tabs,next] of [
    ["contributor",["tasks"],"First review"],
    ["manager",["gantt"],"Second review"],
    ["contributor",["tasks","library"],"Ready"]
  ]){
    const [preview]=await grant(role,...tabs);
    const shared=await read(member);
    const renamed=editSection(shared.plan,next,prior);
    if(tabs.includes("library")){
      const forged=structuredClone(renamed);
      forged.library.items[0].title="Unauthorized";
      assert.equal(await write(member,{...shared,plan:forged}),403);
    }
    assert.equal(await write(member,{...shared,plan:renamed}),200);
    const {plan}=await read();
    assert.deepEqual(plan.sections,[next,"Final"]);
    assert.deepEqual(plan.tasks[1],{...hidden,group:next});
    assert.equal(plan.library.items[0].section,next);
    assert.deepEqual(plan.library.taskLinks,base.library.taskLinks);
    for(const {plan} of [await read(member),await read(owner,preview)]){
      assert.deepEqual(plan.sections,[next,"Final"]);
      assert.equal(JSON.stringify(plan).includes(hidden.id),false);
    }
    prior=next;
  }
  const now=await read();
  const restored=changeRetirement(now.plan,hidden.id,{restore:true});
  assert.equal(await write(owner,{...now,plan:restored}),200);
  const {plan}=await read();
  assert.equal(plan.tasks[1].parentId,hidden.parentId);
  assert.equal(plan.tasks[1].group,"Ready");
  assert.equal(plan.tasks[1].retirementHistory[0].reason,reason.retireReason);
  assert.deepEqual(plan.library.taskLinks,base.library.taskLinks);
});

test("a parent move carries only its retired child and leaves the old section in place",async t=>{
  const base=sectionPlan(true);
  const {grant,read,write}=await setup(t,base);
  await grant("contributor","tasks");
  const shared=await read(member);
  shared.plan.tasks[0].group="Final";
  assert.equal(await write(member,shared),200);
  const {plan}=await read();
  assert.deepEqual(plan.sections,base.sections);
  assert.deepEqual(plan.tasks[1],{...base.tasks[1],group:"Final"});
  assert.deepEqual(plan.library,base.library);
});

test("a shared file keeps its implicit section after the only task there retires",async t=>{
  const base=sectionPlan(false);
  delete base.sections;
  base.tasks[0].group="Final";
  const {grant,read,write}=await setup(t,base);
  const [preview]=await grant("manager","gantt","library");
  const shared=await read(member);
  assert.equal(shared.plan.tasks.length,1);
  assert.equal((await read(owner,preview)).plan.library.items[0].section,"Drafts");
  assert.equal(await write(member,{...shared,plan:editSection(shared.plan,"Archived drafts","Drafts")}),200);
  const {plan}=await read();
  assert.equal(plan.library.items[0].section,"Archived drafts");
  assert.deepEqual(plan.tasks[1],{...base.tasks[1],group:"Archived drafts"});
});
