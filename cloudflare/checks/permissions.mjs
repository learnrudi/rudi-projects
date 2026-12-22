import test from "node:test";
import assert from "node:assert/strict";
import {examplePlans} from "../../scripts/examples.mjs";
import {fixture,owner} from "../workspace-fixture.mjs";
import {availableTabs,visibleDocument} from "../permissions.mjs";
import {validatePlan} from "../../src/plan.mjs";

const viewer="one@example.org",other="two@example.org";
const snapshot=async res=>JSON.parse((await res.text()).split('id="baseline">')[1].split("</script>")[0]);
const plan=examplePlans().find(row=>row.type==="project");
async function setup(t){
  const {send,dispose,db}=await fixture();
  t.after(dispose);
  const api=(actor,action,data={})=>send("/workspace/api",actor,{action,...data});
  async function project(name,role="viewer"){
    const {slug}=await (await api(owner,"save",{plan:{...plan,name}})).json();
    for(const email of [viewer,other]){
      const {code}=await (await api(owner,"invite",{slug,email,role})).json();
      assert.equal((await api(email,"accept",{code})).status,200);
    }
    const path="/workspace/plans/"+slug;
    const read=()=>send(path+"/permissions").then(res=>res.json());
    const {viewers,allowed,projectRevision}=await read();
    const {id,email,revision}=viewers[0];
    const choice={projectRevision,id,email,revision,member:null};
    const save=(tabs,patch={})=>send(path+"/permissions",owner,{...choice,tabs,...patch});
    return {slug,path,allowed,choice,save,read};
  }
  return {send,db,api,project};
}


test("a pending email can start with one tab and cannot read anything until acceptance",async t=>{
  const {api,send}=await setup(t);
  const {slug}=await (await api(owner,"save",{plan})).json();
  const path="/workspace/plans/"+slug;
  const {code}=await (await api(owner,"invite",{slug,email:viewer,role:"viewer"})).json();
  const {projectRevision,viewers:[{id,revision,email,pending}]}=await (await send(path+"/permissions")).json();
  assert.equal(pending,1);
  const choice={id,revision,email,projectRevision,tabs:["library"],member:null};
  assert.equal((await send(path+"/permissions",owner,choice)).status,200);
  assert.equal((await send(path,viewer)).status,403);
  assert.equal((await api(other,"accept",{code})).status,403);
  assert.equal((await api(viewer,"accept",{code})).status,200);
  const allowed=await snapshot(await send(path,viewer));
  assert.deepEqual(allowed.plan.library.items,plan.library.items.map(({section,...item})=>item));
  assert.deepEqual(allowed.plan.tasks,[]);
  assert.equal((await send(path+"/permissions",owner,{...choice,revision:1})).status,409);
  assert.equal((await api(owner,"revoke",{slug,email,code})).status,200);
  assert.equal((await send(path,viewer)).status,403);
  const again=await api(owner,"invite",{slug,email,role:"viewer"});
  await api(viewer,"accept",{code:(await again.json()).code});
  assert.deepEqual((await snapshot(await send(path,viewer))).plan,allowed.plan);
});

test("tab access is separate for every plan and account, and zero needs confirmation",async t=>{
  const {send,api,project}=await setup(t);
  const {path,save,choice,allowed,read}=await project("First");
  const second=await project("Second");
  const preview=path+"/preview/"+choice.id;
  assert.equal((await send(path+"/permissions",viewer)).status,403);
  assert.equal((await send(preview,viewer)).status,403);
  assert.equal((await send(preview,owner,{})).status,405);
  assert.equal((await send(path+"/permissions",viewer,{...choice,tabs:["tasks"]})).status,403);
  assert.equal((await save([], {confirmHideAll:"true"})).status,400);
  for(const tabs of [[],["tasks","tasks"],["bogus"],"team"])assert.equal((await save(tabs)).status,400);
  assert.equal((await save(["team"],{email:owner})).status,409);
  assert.equal((await save(["team"],{projectRevision:"stale"})).status,409);
  assert.equal((await second.save(["team"],choice)).status,409);
  const bits=allowed.map(key=>Number(key==="tasks")).join("");
  const draft=await snapshot(await send(preview+"/draft/"+bits));
  assert.ok(draft.plan.tasks.length);
  assert.deepEqual(draft.plan.team,[]);
  assert.equal(draft.plan.library,undefined);
  assert.deepEqual((await read()).viewers[0].tabs,allowed);
  assert.equal((await save(["overview"])).status,200);
  assert.equal((await save(["team"])).status,409);
  const view=await snapshot(await send(path,viewer));
  assert.deepEqual(view,await snapshot(await send(preview)));
  assert.equal(view.plan.objective,plan.objective);
  assert.deepEqual(view.plan.tasks,[]);
  assert.deepEqual(view.plan.team,[]);
  assert.deepEqual(view.plan.deliverables,[]);
  assert.equal(view.plan.library,undefined);
  const list=async()=>(await (await api(viewer,"list")).json()).plans;
  const summary=(await list()).find(row=>row.name==="First");
  assert.deepEqual(summary.team,[]);
  assert.equal(summary.nextTask,null);
  assert.equal(summary.total,0);
  assert.equal((await save([],{revision:1,confirmHideAll:true})).status,200);
  assert.equal((await send(path,viewer)).status,403);
  assert.match(await (await send(preview)).text(),/All tabs hidden/);
  assert.deepEqual((await list()).map(row=>row.name),["Second"]);
  for(const [url,actor] of [[path,other],[second.path,viewer],[path,owner]]){
    const {plan:copy}=await snapshot(await send(url,actor));
    assert.deepEqual(copy.tasks,plan.tasks);
    assert.deepEqual(copy.library,plan.library);
  }
  assert.equal((await save(["library"],{revision:2})).status,200);
  assert.equal((await list()).length,2);
  assert.equal((await save(allowed,{revision:3})).status,200);
  assert.deepEqual((await snapshot(await send(path,viewer))).plan.library,plan.library);
});

test("restricted contributor edits the shared schedule without replacing hidden fields",async t=>{
  const {project,send,db}=await setup(t);
  const {slug,path,read,save}=await project("Edit","contributor");
  assert.equal((await save(["tasks"])).status,200);
  const {edition,plan:copy}=await snapshot(await send(path,viewer));
  const update=plan=>send(path,viewer,{plan,revision:edition});
  copy.tasks[0].name="Changed";
  assert.equal((await update({...copy,objective:"replace"})).status,403);
  assert.equal((await update(copy)).status,200);
  const saved=await snapshot(await send(path));
  assert.deepEqual(saved.plan,{...plan,name:"Edit",tasks:copy.tasks});
  assert.equal((await save(["overview"],{revision:1,projectRevision:saved.edition})).status,200);
  assert.equal((await send(path,viewer,{plan:copy,revision:saved.edition})).status,403);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=? AND email=?").bind(slug,viewer).run();
  assert.equal((await read()).viewers.length,1);
  assert.equal((await save(["tasks"],{revision:2,projectRevision:saved.edition})).status,409);
});

test("each project, role and campaign tab can stand alone without unrelated records",()=>{
  for(const plan of examplePlans())for(const tab of availableTabs(plan)){
    const filtered=validatePlan(JSON.parse(visibleDocument(JSON.stringify(plan),[tab])));
    if(tab!=="library")assert.equal(filtered.library,undefined);
    if(tab!=="team")assert.deepEqual(filtered.team,[]);
    if(!["tasks","gantt"].includes(tab))assert.deepEqual(filtered.tasks,[]);
    if(tab!=="overview")assert.equal(filtered.objective,"");
    for(const custom of filtered.tabs??[])if(custom.items)assert.equal(custom.id,tab);
  }
});
