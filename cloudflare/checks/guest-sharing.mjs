import test from "node:test";
import assert from "node:assert/strict";
import {examplePlans} from "../../scripts/examples.mjs";
import {separateTeam,fixture,listed,owner,origin} from "../workspace-fixture.mjs";

const guest="pat+design@client.example";
const plan=examplePlans().find(p=>p.type==="project");

async function setup(t,shared="guests"){
  const {send,db,dispose}=await fixture(undefined,{shared,manager:true});
  t.after(dispose);
  const admin=(action,data={},who=owner)=>send("/workspace/api",who,{action,...data});
  const {slug}=await (await admin("save",{plan})).json();
  const invite=(options={})=>admin("invite",{slug,email:guest,role:"viewer",...options});
  const visit=(path,email=guest,body,from=origin)=>send(path,email,body,from,"guests");
  const join=(code,email)=>visit("/shared/api",email,{action:"accept",code});
  const path="/shared/plans/"+slug;
  return {db,send,admin,invite,visit,join,path,slug};
}

async function snapshot(response){
  assert.equal(response.status,200);
  return JSON.parse((await response.text()).split('id="baseline">')[1].split("</script>")[0]);
}

test("a guest can open only the invited project, with only the selected tabs",async t=>{
  const {invite,visit,join,path,slug,admin,send}=await setup(t);
  const response=await invite({email:" "+guest.toUpperCase()+" "});
  assert.equal(response.status,200);
  const {code}=await response.json();
  assert.ok(code);
  assert.equal((await visit(path)).status,403);
  assert.equal((await join(code,"someone@client.example")).status,403);
  assert.equal((await admin("accept",{code},guest)).status,403);
  assert.equal((await join(code)).status,200);
  assert.equal((await join(code)).status,403);
  const saved=await snapshot(await visit(path));
  assert.equal(saved.plan.name,plan.name);
  assert.equal(saved.plan.objective,plan.objective);
  assert.deepEqual(saved.plan.tasks,[]);
  assert.deepEqual(saved.plan.team,[]);
  assert.equal(saved.plan.library,undefined);
  assert.equal((await visit(path,guest,{revision:saved.edition,plan:saved.plan})).status,403);
  const other=await (await admin("save",{plan:{...plan,name:"Private client"},teamChoices:separateTeam(plan)})).json();
  assert.equal((await visit("/shared/plans/"+other.slug)).status,403);
  assert.equal((await send("/workspace/plans/"+slug,guest)).status,403);
  assert.equal((await admin("revoke",{slug,email:guest,code})).status,200);
  assert.equal((await visit(path)).status,403);
  assert.equal((await join(code)).status,403);
});

test("one guest has independent file access and revocation on two projects",async t=>{
  const {admin,invite,visit,join,path,slug,send}=await setup(t);
  const second=await (await admin("save",{plan:{...plan,name:"Second engagement"},teamChoices:separateTeam(plan)})).json();
  const {code}=await (await invite({tabs:["library"]})).json();
  const other=await (await invite({slug:second.slug,tabs:["tasks"]})).json();
  const secondPath="/shared/plans/"+second.slug;
  assert.equal((await join(code)).status,200);
  assert.equal((await visit(secondPath)).status,403);
  assert.equal((await join(other.code)).status,200);
  const first=await snapshot(await visit(path));
  assert.deepEqual(first.plan.tasks,[]);
  assert.deepEqual(first.plan.library.items,listed(plan).library.items.map(({section,...item})=>item));
  const readOther=async()=> (await snapshot(await visit(secondPath))).plan;
  assert.equal((await readOther()).library,undefined);
  const endpoint="/workspace/plans/"+slug+"/permissions";
  const {projectRevision,viewers:[{id,revision,email}]}=await (await send(endpoint)).json();
  const limited={projectRevision,id,revision,email,member:null,tabs:["overview"]};
  assert.equal((await send(endpoint,owner,limited)).status,200);
  assert.equal((await snapshot(await visit(path))).plan.library,undefined);
  assert.equal((await admin("revoke",{email,slug,code})).status,200);
  assert.equal((await visit(path)).status,403);
  assert.deepEqual((await readOther()).tasks,plan.tasks);
});

test("a separate Access audience isolates guest links from workspace and pilot tools",async t=>{
  const {send,visit,invite,join,admin,path,slug}=await setup(t);
  const {code}=await (await invite()).json();
  const link="/shared/join/"+code;
  for(const url of [link,path]){
    assert.equal((await visit(url,"")).status,401);
    for(const aud of ["pilot","online","unknown"])assert.equal((await send(url,guest,undefined,origin,aud)).status,401);
    assert.equal((await visit(url,owner)).status,403);
  }
  assert.equal((await visit("/shared/api",guest,{action:"accept",code},"https://other.example")).status,403);
  assert.equal((await join(code)).status,200);
  for(const url of ["/workspace","/workspace/plans/"+slug,"/projects/building-rudi-projects"])
    assert.equal((await visit(url)).status,401);
  for(const url of ["/shared","/shared/","/shared/members/"+slug,"/shared/task-manager/1",
    path+"/activity",path+"/permissions",path+"/preview/1",path+"/github",path+"?draft=1"])
    assert.equal((await visit(url)).status,404,url);
  for(const action of ["list","save","members","invite","revoke"]){
    assert.equal((await visit("/shared/api",guest,{action,slug,code})).status,403);
    assert.equal((await admin(action,{slug,code},guest)).status,403);
  }
});

test("sharing is unavailable if the guest audience is missing or reused",async t=>{
  for(const aud of ["","online","pilot"]){
    const {admin,invite,visit,path,slug}=await setup(t,aud);
    assert.equal((await (await admin("members",{slug})).json()).guestTabs,null);
    assert.equal((await invite()).status,400);
    assert.equal((await visit(path)).status,404);
    assert.equal((await invite({email:"teammate@example.org"})).status,200);
  }
});

test("guest contributors can update the shared schedule while hidden fields and files survive",async t=>{
  const {visit,join,invite,send,slug,path,admin}=await setup(t);
  const {code}=await (await invite({role:"contributor",tabs:["tasks"]})).json();
  assert.equal((await join(code)).status,200);
  const {plan:partial,edition}=await snapshot(await visit(path));
  assert.equal(partial.objective,"");
  assert.equal(partial.library,undefined);
  assert.deepEqual(partial.team,[]);
  const save=changes=>visit(path,guest,{plan:{...partial,...changes},revision:edition});
  assert.equal((await save({objective:"Wrong"})).status,403);
  const tasks=structuredClone(partial.tasks);
  tasks[0].name="Confirmed with client";
  assert.equal((await save({tasks})).status,200);
  assert.equal((await save({tasks})).status,409);
  const full=await snapshot(await send("/workspace/plans/"+slug));
  assert.deepEqual(full.plan,{...listed(plan),tasks});
  assert.equal((await admin("revoke",{email:guest,slug,code})).status,200);
  assert.equal((await save({tasks})).status,403);
});

test("guest invitations are owner-only, expire, and preserve saved limits after replacement or removal",async t=>{
  const {visit,join,invite,send,slug,path,admin,db}=await setup(t);
  for(const email of [owner,"","a@b","a,b@client.example","*@client.example","a@.invalid","a@b..example"])
    assert.equal((await invite({email})).status,400,email);
  for(const tabs of [null,[],["hidden"],["overview","overview"],["activity"]])
    assert.equal((await invite({tabs})).status,400);
  assert.equal((await invite({role:"owner"})).status,400);
  assert.equal((await admin("invite",{email:guest,slug,role:"viewer"},"team@example.org")).status,403);
  const {code:old}=await (await invite({tabs:["tasks"]})).json();
  await db.prepare("UPDATE workspace_invites SET expires=0 WHERE project=?").bind(slug).run();
  assert.equal((await join(old)).status,403);
  const {code}=await (await invite()).json();
  assert.equal((await join(old)).status,403);
  const endpoint="/workspace/plans/"+slug+"/permissions";
  const roster=async()=> (await send(endpoint)).json();
  const {viewers:[row],projectRevision}=await roster();
  assert.equal(row.pending,1);
  assert.deepEqual(row.tabs,["tasks"]);
  assert.equal((await visit(path)).status,403);
  assert.equal((await admin("revoke",{email:guest,slug,code:old})).status,409);
  assert.equal((await join(code)).status,200);
  assert.equal((await invite({role:"contributor"})).status,409);
  const {viewers:[{id,revision,email}]}=await roster();
  assert.equal((await send(endpoint,owner,{id,email,revision,projectRevision,member:null,tabs:[],confirmHideAll:true})).status,200);
  assert.equal((await visit(path)).status,403);
  assert.equal((await admin("revoke",{email,slug,code})).status,200);
  const conflict=await invite({tabs:["library"]});
  assert.equal(conflict.status,409);
  const prior=await conflict.json();
  assert.deepEqual(prior.savedTabs,[]);
  assert.equal((await invite({tabs:["library"],keepRevision:prior.revision-1})).status,409);
  const fresh=await (await invite({tabs:["library"],keepRevision:prior.revision})).json();
  assert.equal((await join(fresh.code)).status,200);
  assert.equal((await visit(path)).status,403);
  assert.deepEqual((await roster()).viewers[0].tabs,[]);
});

test("delegation requires an active accepted grant and never follows a replacement invitation",async t=>{
  const {admin,invite,visit,join,path,slug,send}=await setup(t);
  const {code}=await (await invite({tabs:["team","gantt"]})).json();
  assert.equal((await join(code)).status,200);
  const endpoint="/workspace/plans/"+slug+"/permissions";
  const {viewers:[row],projectRevision}=await (await send(endpoint)).json();
  const {id,email,revision,member,linkId,tabs}=row;
  const body={id,email,revision,member,linkId,tabs,projectRevision,policy:{role:"manager",first:"gantt"}};
  assert.equal((await send(endpoint,owner,body)).status,200);
  assert.equal((await visit(path+"/permissions")).status,200);
  assert.equal((await visit(path+"/preview/1")).status,404);
  assert.equal((await admin("revoke",{slug,email,code})).status,200);
  assert.equal((await visit(path+"/permissions")).ok,false);
  const next=await (await invite({tabs})).json();
  assert.equal((await join(next.code)).status,200);
  assert.equal((await visit(path+"/permissions")).status,404);
  const page=await (await visit(path)).text();
  assert.match(page,/data-project-role="viewer"/);
});
