import test from "node:test";
import assert from "node:assert/strict";
import {examplePlans} from "../../scripts/examples.mjs";
import {fixture,listed,owner} from "../workspace-fixture.mjs";
import {initialize} from "../provision.mjs";
import {webTabs,effectiveTabs,visibleDocument} from "../permissions.mjs";
import {allowListedFiles,builtInTabs,createPlan,validatePlan,withCapabilities} from "../../src/plan.mjs";

// These tests edit plans as the hosted page does. The Worker keeps its own copy of this setting.
allowListedFiles();

const viewer="one@example.org",other="two@example.org";
const snapshot=async res=>JSON.parse((await res.text()).split('id="baseline">')[1].split("</script>")[0]);
const plan=examplePlans().find(row=>row.type==="project");
// Every plan type can hold both tools. Each record carries text that must not leave the server.
const example=type=>examplePlans().find(row=>row.type===type);
function bothTools(type,plan=example(type)){
  const base=withCapabilities(plan,["deliverables","outreach"]);
  const owner=base.team[0].name;
  return validatePlan({...base,
    prospects:[{id:"lead",name:"Secret prospect",company:"Example",email:"secret@example.org",notes:"Secret prospect notes",owner}],
    sequences:[{id:"mail",name:"Secret sequence",prospectId:"lead",email:"Secret message"}],
    deliverables:[{id:"output",name:"Secret deliverable",notes:"Secret deliverable notes",owner}]});
}
const filtered=(document,tabs)=>JSON.parse(visibleDocument(JSON.stringify(document),tabs));
async function setup(t){
  const {send,dispose,db}=await fixture();
  t.after(dispose);
  const api=(actor,action,data={})=>send("/workspace/api",actor,{action,...data});
  async function project(name,role="viewer",base=plan){
    const {slug}=await (await api(owner,"save",{plan:{...base,name}})).json();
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


test("add a linked human in one save, including a private library and an unchanged restricted grant",async t=>{
  const {send,project,db}=await setup(t);
  const {path,slug,choice,save,read}=await project("Linked member");
  const second=await project("Independent project");
  const before=await snapshot(await send(path));
  assert.equal((await save(["gantt"])).status,200);
  const request=data=>send(path+"/permissions",owner,data);
  const body={...choice,action:"add",role:"Partner",member:"New Person",accessRole:"viewer",revision:1,tabs:null};
  const original=await db.prepare("SELECT * FROM project_tab_access WHERE project=?").bind(slug).first();
  const res=await request(body);
  assert.equal(res.status,200);
  const {revision,linkId}=await res.json();
  const now=await snapshot(await send(path));
  assert.equal(now.edition,revision);
  assert.deepEqual(now.plan.team.pop(),{type:"human",name:"New Person",role:"Partner"});
  assert.deepEqual(now.plan,before.plan);
  assert.ok(!JSON.stringify(now.plan).includes(viewer));
  assert.deepEqual(await db.prepare("SELECT * FROM project_tab_access WHERE project=?").bind(slug).first(),original);
  const data=await read();
  assert.equal(data.viewers[0].linkId,linkId);
  assert.equal(data.viewers[0].member,"New Person");
  assert.deepEqual(data.viewers[0].tabs,["gantt"]);
  assert.equal((await second.read()).viewers[0].member,null);
  const event=await db.prepare("SELECT details FROM plan_activity WHERE project=? AND revision=?").bind(slug,revision).first();
  assert.deepEqual(JSON.parse(event.details).fields,["team"]);
  assert(!event.details.includes(viewer));
  assert.equal((await request(body)).status,409);
  assert.equal((await request({...body,projectRevision:revision,member:"Different"})).status,409);
  assert.deepEqual((await snapshot(await send(path))).plan.team.length,before.plan.team.length+1);
});

test("new profile with a changed tab draft rejects invalid, unauthorized or stale forms without partial writes",async t=>{
  const {send,project,api}=await setup(t);
  const {path,slug,choice,read,save}=await project("Guarded","contributor");
  const body={...choice,action:"add",member:"New Teammate",role:"Operations",accessRole:"contributor",tabs:["team","tasks"]};
  const endpoint=path+"/permissions";
  const add=(patch={})=>send(endpoint,owner,{...body,...patch});
  const original=await read();
  assert.equal((await send(endpoint,viewer,body)).status,403);
  assert.equal((await add({email:owner})).status,403);
  for(const patch of [{member:"alex rivera"},{member:" "},{tabs:[]},{tabs:["unknown"]},{tabs:["team","team"]},{tabs:[],confirmHideAll:1},{role:9},{type:"agent"}])
    assert.equal((await add(patch)).status,400);
  for(const patch of [{projectRevision:"stale"},{revision:1},{accessRole:"viewer"},{email:other},{email:"stranger@example.org"}])
    assert.equal((await add(patch)).status,409);
  assert.deepEqual(await read(),original);
  assert.equal((await save(["overview"])).status,200);
  assert.equal((await add()).status,409);
  assert.equal((await read()).projectRevision,body.projectRevision);
  assert.equal((await add({revision:1})).status,200);
  const result=await read();
  assert.deepEqual(result.viewers[0].tabs,body.tabs);
  assert.equal(result.viewers[0].revision,2);
  assert.deepEqual(result.viewers[1],original.viewers[1]);
  const otherRow=result.viewers[1];
  const second={email:other,id:otherRow.id,member:"No Access",projectRevision:result.projectRevision,tabs:[],confirmHideAll:true};
  assert.equal((await add(second)).status,200);
  assert.equal((await send(path,other)).status,403);
  assert.equal((await send(path,viewer)).status,200);
  const {code}=await (await api(owner,"invite",{slug,email:"pending@example.org",role:"viewer"})).json();
  const fresh=await read();
  const pending=fresh.viewers.find(row=>row.pending);
  const attempt={email:pending.email,id:pending.id,member:"Pending",accessRole:"viewer",projectRevision:fresh.projectRevision};
  assert.equal((await add(attempt)).status,409);
  await api(pending.email,"accept",{code});
  assert.equal((await add(attempt)).status,409);
  assert.equal((await read()).projectRevision,fresh.projectRevision);
});

test("a failed tab write rolls back both the new member and the link",async t=>{
  const {send,project,db}=await setup(t);
  const {path,choice,read}=await project("Rollback");
  const original=await read();
  const plan=await snapshot(await send(path));
  await db.prepare("CREATE TRIGGER fail_grant BEFORE INSERT ON project_tab_access BEGIN SELECT RAISE(ABORT,'test'); END").run();
  const res=await send(path+"/permissions",owner,{...choice,action:"add",member:"New Person",role:"",accessRole:"viewer",tabs:["gantt"]});
  assert.equal(res.status,503);
  assert.deepEqual(await read(),original);
  assert.deepEqual(await snapshot(await send(path)),plan);
});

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
  assert.deepEqual(allowed.plan.library.items,listed(plan).library.items.map(({section,...item})=>item));
  assert.deepEqual(allowed.plan.tasks,[]);
  assert.equal((await send(path+"/permissions",owner,{...choice,revision:1})).status,409);
  assert.equal((await api(owner,"revoke",{slug,email,code})).status,200);
  assert.equal((await send(path,viewer)).status,403);
  const again=await api(owner,"invite",{slug,email,role:"viewer"});
  await api(viewer,"accept",{code:(await again.json()).code});
  assert.deepEqual((await snapshot(await send(path,viewer))).plan,allowed.plan);
});


test("profile linking is owner-only, unique and separate from tab grants",async t=>{
  const {send,db,project,api}=await setup(t);
  const {slug,path,save,read}=await project("Links");
  const second=await project("Independent");
  const endpoint=path+"/permissions";
  const data=await read();
  assert.equal(data.owner,owner);
  const [one,two]=data.viewers;
  const action=(row,member)=>({action:"link",email:row.email,id:row.id,member,projectRevision:data.projectRevision,linkId:null});
  const request=body=>send(endpoint,owner,body);
  const first=action(one,"Alex Rivera");
  const records=async()=> (await db.prepare("SELECT * FROM project_tab_access ORDER BY project,email").all()).results;
  assert.equal((await save(["gantt"])).status,200);
  const original=await records();
  assert.equal((await send(endpoint,viewer,first)).status,403);
  assert.equal((await request({...first,tabs:[]})).status,400);
  assert.equal((await request({...first,member:"Build Agent"})).status,400);
  assert.equal((await request({...first,email:two.email})).status,409);
  assert.equal((await request({...first,email:owner})).status,409);
  assert.equal((await request({...first,projectRevision:"old"})).status,409);
  assert.equal((await request(first)).status,200);
  assert.equal((await request(action(two,"Alex Rivera"))).status,409);
  assert.equal((await request(action(one,"Sam Lee"))).status,409);
  assert.equal((await second.read()).viewers[0].member,null);
  const linked=(await read()).viewers[0];
  assert.equal(linked.member,first.member);
  assert.ok(linked.linkId);
  assert.deepEqual(linked.tabs,["gantt"]);
  const guard={revision:linked.revision,linkId:linked.linkId,member:linked.member};
  assert.equal((await save(["tasks"],{revision:1})).status,409);
  assert.equal((await save(["tasks"],{...guard,member:"Sam Lee"})).status,409);
  const unlink={...first,action:"unlink",linkId:linked.linkId};
  assert.equal((await request({...unlink,linkId:"old"})).status,409);
  assert.equal((await request(unlink)).status,200);
  assert.equal((await request(first)).status,200);
  assert.equal((await request(unlink)).status,409);
  assert.equal((await save(["tasks"],guard)).status,409);
  assert.deepEqual(await records(),original);
  const current=(await read()).viewers[0];
  assert.equal((await save(["tasks"],{...guard,linkId:current.linkId})).status,200);
  const page=await send(path,viewer);
  const html=await page.text();
  assert.ok(!html.includes(current.linkId)&&!html.includes(viewer));
  const {members}=await (await api(owner,"members",{slug})).json();
  const {code}=members.find(m=>m.email===viewer);
  assert.equal((await api(owner,"revoke",{slug,email:viewer,code})).status,200);
  assert.equal((await request(action(two,"Alex Rivera"))).status,200);
  const copy=await snapshot(await send(path));
  const {putMember}=await import("../../src/plan.mjs");
  const rename=putMember(copy.plan,{...copy.plan.team[0],name:"New name"},"Alex Rivera");
  assert.equal((await send(path,owner,{revision:copy.edition,plan:rename})).status,200);
  assert.equal((await read()).viewers[0].member,null);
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
  assert.deepEqual(allowed.slice(-2),["board","calendar"]);
  assert.deepEqual((await read()).viewers[0].tabs,allowed.slice(0,-2));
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
    assert.deepEqual(copy.library,listed(plan).library);
  }
  assert.equal((await save(["library"],{revision:2})).status,200);
  assert.equal((await list()).length,2);
  assert.equal((await save(allowed,{revision:3})).status,200);
  assert.deepEqual((await snapshot(await send(path,viewer))).plan.library,listed(plan).library);
});

test("each new layout is read-only in isolation even for a contributor",async t=>{
  const {send,project}=await setup(t);
  for(const layout of ["board","calendar"]){
    const {path,save,read}=await project(layout,"contributor");
    assert.equal((await save([layout])).status,200);
    assert.deepEqual((await read()).viewers[0].tabs,[layout]);
    const visible=await snapshot(await send(path,viewer));
    assert.equal(visible.plan.tasks.length,plan.tasks.length);
    assert.equal(visible.plan.library,undefined);
    assert.deepEqual(visible.plan.team,[]);
    assert.equal((await send(path,viewer,{plan:visible.plan,revision:visible.edition})).status,403);
  }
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
  assert.deepEqual(saved.plan,{...listed(plan),name:"Edit",tasks:copy.tasks});
  assert.equal((await save(["overview"],{revision:1,projectRevision:saved.edition})).status,200);
  assert.equal((await send(path,viewer,{plan:copy,revision:saved.edition})).status,403);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=? AND email=?").bind(slug,viewer).run();
  assert.equal((await read()).viewers.length,1);
  assert.equal((await save(["tasks"],{revision:2,projectRevision:saved.edition})).status,409);
});

test("added tabs stay private for implicit, explicit, pending and future members until shared",async t=>{
  const {api,send,project}=await setup(t);
  const {path,slug,read,save,allowed}=await project("Confidential","contributor");
  assert.equal((await save(allowed)).status,200);
  const pending="pending@example.org",later="later@example.org";
  const invite=async email=>(await api(owner,"invite",{slug,email,role:"viewer"})).json();
  const {code}=await invite(pending);
  const {plan:original,edition}=await snapshot(await send(path));
  const extra={id:"custom-budget",name:"Budget",visible:true,items:[{name:"Private budget",done:false,notes:"owner only"}]};
  const next={...original,tabs:[...(original.tabs??builtInTabs(original)),extra]};
  assert.equal((await send(path,owner,{plan:next,revision:edition})).status,200);
  const data=await read();
  assert.ok(data.allowed.includes(extra.id));
  assert.equal(data.viewers.length,3);
  for(const row of data.viewers){
    assert.deepEqual(row.tabs,row.email===viewer?allowed:allowed.slice(0,-2));
    const preview=await snapshot(await send(path+"/preview/"+row.id));
    assert.ok(!JSON.stringify(preview).includes(extra.id));
  }
  assert.equal((await api(pending,"accept",{code})).status,200);
  assert.equal((await api(later,"accept",{code:(await invite(later)).code})).status,200);
  for(const email of [viewer,other,pending,later]){
    const res=await send(path,email);
    assert.equal(res.status,200);
    assert.doesNotMatch(await res.text(),/Private budget|custom-budget/);
  }
  const {plan:copy,edition:revision}=await snapshot(await send(path,other));
  copy.tasks[0].name="Still editable";
  assert.equal((await send(path,other,{plan:copy,revision})).status,200);
  assert.deepEqual((await snapshot(await send(path))).plan.tabs.at(-1),extra);
  assert.equal((await save([extra.id],{revision:1,projectRevision:(await read()).projectRevision})).status,200);
  assert.deepEqual((await snapshot(await send(path,viewer))).plan.tabs.at(-1),extra);
  assert.doesNotMatch(await (await send(path,other)).text(),/Private budget/);
  assert.equal((await send(path,viewer,{plan:copy,revision})).status,403);
});

test("first upgrade preserves custom tabs without writing grants or widening on repeated migrations",async t=>{
  const {api,send,db}=await setup(t);
  const old={id:"custom-original",name:"Original",visible:true,items:[]};
  const extra={...old,id:"custom-later",name:"Later"};
  const copy={...plan,tabs:[...builtInTabs(plan),old]};
  const {slug}=await (await api(owner,"save",{plan:copy})).json();
  const path="/workspace/plans/"+slug;
  const {code}=await (await api(owner,"invite",{slug,email:viewer,role:"viewer"})).json();
  await api(viewer,"accept",{code});
  const migrate=()=>initialize(sql=>db.prepare(sql).run());
  await db.prepare("DROP TABLE original_tab_layouts").run();
  assert.equal((await send(path,viewer)).status,503);
  await migrate();
  const {plan:visible,edition}=await snapshot(await send(path,viewer));
  assert.deepEqual(visible.tabs.at(-1),old);
  const updated={...copy,tabs:[...copy.tabs,extra]};
  assert.equal((await send(path,owner,{plan:updated,revision:edition})).status,200);
  await migrate();
  assert.deepEqual((await snapshot(await send(path,viewer))).plan.tabs,visible.tabs);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM project_tab_access").first()).n,0);
});

test("a future built-in and its data start private even without a saved selection",()=>{
  const ids=["overview","library","budget"];
  assert.deepEqual(effectiveTabs(ids,null),["overview","library"]);
  assert.deepEqual(effectiveTabs(ids,"[]"),[]);
  assert.deepEqual(effectiveTabs(ids,'["budget"]'),["budget"]);
  const document=JSON.stringify({...plan,budget:[{name:"hidden"}]});
  assert.equal(JSON.parse(visibleDocument(document,["overview"])).budget,undefined);
});

test("each project, role and campaign tab can stand alone without unrelated records",()=>{
  for(const plan of examplePlans())for(const tab of webTabs(plan)){
    const filtered=validatePlan(JSON.parse(visibleDocument(JSON.stringify(plan),[tab])));
    if(tab!=="library")assert.equal(filtered.library,undefined);
    if(tab!=="team")assert.deepEqual(filtered.team,[]);
    if(["tasks","gantt","board","calendar"].includes(tab))assert.equal(filtered.tasks.length,plan.tasks.length);
    else assert.deepEqual(filtered.tasks,[]);
    if(tab!=="overview")assert.equal(filtered.objective,"");
    for(const custom of filtered.tabs??[])if(custom.items)assert.equal(custom.id,tab);
  }
});

test("hosted access follows each plan's tools when no tab list is saved",()=>{
  const optional=plan=>{
    const {tabs,...older}=plan;
    const allowed=webTabs(older);
    assert.deepEqual(allowed.slice(-2),["board","calendar"]);
    return allowed.slice(4,-2);
  };
  const campaign=createPlan("Older campaign","2026-12","campaign");
  assert.deepEqual(optional(campaign),["prospects","sequences","pipeline","analytics","library"]);
  assert.deepEqual(optional(withCapabilities(campaign,["deliverables"])),["deliverables","analytics","library"]);
  for(const type of ["project","role"])
    assert.deepEqual(optional(createPlan("Older "+type,"2026-12",type)),["deliverables","analytics","library"]);
});

test("outreach records stay hidden on every plan type that uses both tools",()=>{
  for(const type of ["project","campaign","role"]){
    const {prospects,sequences}=filtered(bothTools(type),["overview"]);
    assert.deepEqual({prospects,sequences},{prospects:[],sequences:[]},type);
  }
});

test("deliverables stay hidden on every plan type that uses both tools",()=>{
  for(const type of ["project","campaign","role"])
    assert.deepEqual(filtered(bothTools(type),["overview"]).deliverables,[],type);
});

test("a hidden Team tab clears owner names from prospects and deliverables",()=>{
  for(const type of ["project","campaign","role"]){
    const {team,prospects,deliverables}=filtered(bothTools(type),["prospects","sequences","deliverables"]);
    assert.deepEqual(team,[]);
    assert.deepEqual([prospects,deliverables].map(rows=>rows.map(row=>row.owner)),[[""],[""]],type);
  }
});

test("a restricted account and its previews open a plan with both tools without hidden records",async t=>{
  const {send,project}=await setup(t);
  for(const type of ["project","campaign","role"]){
    const {path,choice,allowed,save}=await project("Both "+type,"viewer",bothTools(type));
    assert.equal((await save(["overview"])).status,200);
    const bits=allowed.map(key=>Number(key==="overview")).join("");
    const preview=path+"/preview/"+choice.id;
    for(const [url,actor] of [[path,viewer],[preview,owner],[preview+"/draft/"+bits,owner]]){
      const res=await send(url,actor);
      assert.equal(res.status,200,type+" "+url);
      const html=await res.text();
      assert.doesNotMatch(html,/Secret|secret@example/);
    }
  }
});

test("records of a turned-off tool stay with the owner even when its tab is still in the layout",async t=>{
  const {send,project}=await setup(t);
  const both=bothTools("project");
  const layout={...both,tabs:builtInTabs(both)};
  for(const [tool,hidden] of [["deliverables",/Secret (prospect|sequence|message)/],["outreach",/Secret deliverable/]]){
    const {path,allowed,save}=await project("Only "+tool,"viewer",withCapabilities(layout,[tool]));
    // The person still has every tab in their saved choice, including the tool's own.
    assert.ok(["deliverables","prospects","sequences","pipeline"].every(key=>allowed.includes(key)));
    assert.equal((await save(allowed)).status,200);
    assert.match(await (await send(path)).text(),hidden);
    const res=await send(path,viewer);
    assert.equal(res.status,200);
    assert.doesNotMatch(await res.text(),hidden);
  }
});

test("a contributor save on a plan with both tools keeps every hidden record",async t=>{
  const {send,project}=await setup(t);
  const both=bothTools("project");
  const off=withCapabilities({...both,tabs:builtInTabs(both)},["deliverables"]);
  // The last contributor was granted every tab before Outreach was turned off.
  const cases=[...["project","campaign","role"].map(type=>[type,bothTools(type),["tasks"]]),["off",off]];
  for(const [name,base,tabs] of cases){
    const {path,save,allowed}=await project("Save "+name,"contributor",base);
    const {plan:original}=await snapshot(await send(path));
    assert.equal((await save(tabs??allowed)).status,200);
    const {plan:copy,edition}=await snapshot(await send(path,viewer));
    assert.deepEqual([copy.prospects,copy.sequences],[[],[]]);
    const update=plan=>send(path,viewer,{plan,revision:edition});
    copy.tasks[0].name="Changed";
    // Records seen as empty cannot be filled in, and the plan's tools cannot be switched.
    const prospects=base.prospects.map(row=>({...row,owner:""}));
    const capabilities=base.capabilities.length>1?["deliverables"]:["deliverables","outreach"];
    for(const patch of [{prospects},{capabilities}])
      assert.equal((await update({...copy,...patch})).status,403,name+" "+Object.keys(patch));
    assert.equal((await update(copy)).status,200);
    assert.deepEqual((await snapshot(await send(path))).plan,{...original,tasks:copy.tasks},name);
  }
});

test("a tool turned on later stays private for people without a saved tab choice",async t=>{
  const {send,project,api}=await setup(t);
  const visibleTabs=html=>/data-visible-tabs="([^"]*)"/.exec(html)[1].split(" ");
  const open=async(path,actor)=>(await send(path,actor)).text();
  const cases=[["project",["prospects","sequences","pipeline"],/Secret (prospect|sequence|message)|secret@example/],
    ["campaign",["deliverables"],/Secret deliverable/],
    ["role",["prospects","sequences","pipeline"],/Secret (prospect|sequence|message)|secret@example/]];
  for(const [type,added,hidden] of cases)for(const role of ["viewer","contributor"])for(const layout of [false,true]){
    const label=[type,role,layout?"saved layout":"no layout"].join(", ");
    const base=layout?{...example(type),tabs:builtInTabs(example(type))}:example(type);
    const {path,read,save}=await project(label,role,base);
    const before=visibleTabs(await open(path,viewer));
    const {plan:original,edition}=await snapshot(await send(path));
    assert.equal((await send(path,owner,{plan:bothTools(type,original),revision:edition})).status,200);
    const html=await open(path,viewer);
    assert.doesNotMatch(html,hidden,label);
    assert.deepEqual(visibleTabs(html),before,label);
    const {plans}=await (await api(viewer,"list")).json();
    assert.ok(plans.some(row=>row.name===label),label);
    // The owner can see that the new tabs exist and that nobody has them yet.
    const {allowed,viewers}=await read();
    assert.ok(added.every(key=>allowed.includes(key)),label);
    for(const row of viewers){
      assert.deepEqual([...row.tabs].sort(),[...before].sort(),label);
      assert.doesNotMatch(await open(path+"/preview/"+row.id),hidden,label);
    }
    // A contributor can keep working on the schedule without losing the private records.
    const full=await snapshot(await send(path));
    if(role==="contributor"){
      const {plan:copy,edition:revision}=await snapshot(await send(path,viewer));
      copy.tasks[0].name="Changed";
      assert.equal((await send(path,viewer,{plan:copy,revision})).status,200,label);
      assert.deepEqual((await snapshot(await send(path))).plan,{...full.plan,tasks:copy.tasks},label);
    }
    // Sharing is the owner's explicit choice, one person at a time.
    assert.equal((await save([...before,...added],{projectRevision:(await read()).projectRevision})).status,200,label);
    assert.match(await open(path,viewer),hidden,label);
    assert.doesNotMatch(await open(path,other),hidden,label);
  }
});

test("initiative managers can edit assigned fields and direct grants but cannot grant management or act on another initiative",async t=>{
  const {send,project,db,api}=await setup(t);
  const {path,save,slug,read}=await project("First");
  const second=await project("Second");
  const tabs=["board","tasks","calendar","team","overview","gantt"];
  const policy={role:"manager",first:"calendar"};
  for(const patch of [{role:"owner"},{first:"library"},{first:null}])
    assert.equal((await save(tabs,{policy:{...policy,...patch}})).status,400);
  assert.equal((await save(tabs,{policy})).status,200);
  const data=await read();
  assert.deepEqual(data.viewers[0].tabs,tabs);
  assert.equal(data.viewers[0].first,"calendar");
  assert.equal((await send(second.path+"/permissions",viewer)).status,403);
  const {plans}=await (await api(viewer,"list")).json();
  assert.equal(plans.find(p=>p.slug===slug).role,"manager");
  const page=await send(path,viewer);
  const {plan:copy,edition:revision}=await snapshot(page);
  assert.equal(copy.library,undefined);
  const post=plan=>send(path,viewer,{plan,revision});
  assert.equal((await post({...copy,branding:{name:"Company",accent:"#ffffff"}})).ok,false);
  const {id,email,member}=data.viewers[1];
  const controls=path+"/permissions";
  const body={id,email,member,revision:0,projectRevision:revision,tabs:["gantt"],policy:{role:"viewer",first:"gantt"}};
  assert.equal((await send(controls,owner,body)).status,200);
  const roster=await (await send(controls,viewer)).json();
  assert.deepEqual(roster.viewers.map(row=>row.email),[other]);
  const change=patch=>send(controls,viewer,{...body,revision:1,...patch});
  assert.equal((await change({policy:{role:"manager",first:"gantt"}})).status,403);
  assert.equal((await change({tabs:["gantt","library"]})).ok,false);
  assert.equal((await change({policy:{role:"contributor",first:"gantt"}})).status,200);
  assert.equal((await change({})).status,409);
  const result=await post({...copy,objective:"New shared brief"});
  assert.equal(result.status,200);
  const fresh=await snapshot(await send(path));
  assert.equal(fresh.plan.objective,"New shared brief");
  assert.deepEqual(fresh.plan.library,listed(plan).library);
  assert.equal((await post(copy)).status,409);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=? AND email=?").bind(slug,viewer).run();
  assert.equal((await send(controls,viewer)).status,403);
  assert.equal((await send(path,viewer)).status,403);
});
