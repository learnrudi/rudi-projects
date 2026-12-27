import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {createPlan} from "../../src/plan.mjs";
import {workspaceAction} from "../workspace.mjs";

const route="/workspace/api";
const staff="collaborator@example.org";
const target=c=>({clientId:c.id,clientRevision:c.revision});
async function setup(t){
  const w=await fixture(undefined,{manager:true,shared:"guest"});
  t.after(w.dispose);
  const post=(body,who=owner)=>w.send(route,who,body);
  const list=async who=>(await post({action:"list"},who)).json();
  const add=async name=>{
    const r=await post({action:"createClient",name});
    assert.equal(r.status,201);
    return {...await r.json(),revision:1};
  };
  const project=c=>({action:"clientProject",...target(c),requestId:crypto.randomUUID(),name:"Discovery",month:"2027-04"});
  return {...w,post,list,add,project};
}

test("owners can create same-named projects for distinct clients and retry without duplicate plans",async t=>{
  const {add,post,list,project,db}=await setup(t);
  const a=await add("  North   Star  "),b=await add("Mesa");
  const first=project(a);
  const created=await post(first);
  assert.equal(created.status,200);
  const {slug}=await created.json();
  assert.match(slug,/^w-[a-f0-9]{64}$/);
  const retried=await post(first);
  assert.equal(retried.status,200);
  assert.equal((await retried.json()).slug,slug);
  const second=await (await post({...first,...target(b)})).json();
  assert.notEqual(second.slug,slug);
  assert.notEqual((await (await post(project(a))).json()).slug,slug);
  const {clients,plans}=await list();
  assert.deepEqual(clients.map(c=>c.name),["Mesa","North Star"]);
  assert.equal(plans.length,3);
  assert.equal(new Set(plans.map(p=>p.planId)).size,3);
  assert.equal(plans.filter(p=>p.clientId===a.id).length,2);
  assert.equal(plans.find(p=>p.slug===second.slug).clientId,b.id);
  for(const table of ["workspace_activity","plan_activity","members","workspace_client_plans"])
    assert.equal(await db.prepare("SELECT count(*) n FROM "+table).first("n"),3);
  assert.equal((await post({...first,month:"invalid"})).status,400);
  assert.equal((await post({...first,clientId:crypto.randomUUID()})).status,409);
  assert.equal((await list()).plans.length,3);
});

test("client names, revisions, assignment races and empty-only removal",async t=>{
  const {add,post,list,project}=await setup(t);
  const a=await add("West"),b=await add("East");
  for(const name of [" ","bad\nname","a".repeat(91),12,"Unassigned"])assert.equal((await post({action:"createClient",name})).status,400);
  assert.equal((await post({action:"createClient",name:" eAst "})).status,409);
  const rename={action:"renameClient",...target(b),name:"New East"};
  assert.equal((await post({...rename,name:"WEST"})).status,409);
  assert.equal((await post(rename)).status,200);
  assert.equal((await post(rename)).status,409);
  assert.equal((await post(project(b))).status,409);
  const {slug}=await (await post(project(a))).json();
  const remove={action:"removeClient",...target(a)};
  assert.equal((await post(remove)).status,409);
  const move={action:"filePlan",slug,filingRevision:1,...target(b)};
  assert.equal((await post(move)).status,409);
  move.clientRevision=2;
  assert.equal((await post(move)).status,200);
  assert.equal((await post({...move,clientId:null})).status,409);
  assert.equal((await post(remove)).status,200);
  assert.equal((await post({...move,clientId:null,filingRevision:2})).status,200);
  assert.equal((await post({...move,filingRevision:0})).status,409);
  assert.equal((await post({action:"removeClient",...target(b),clientRevision:2})).status,200);
  const state=await list();
  assert.deepEqual(state.clients,[]);
  assert.equal(state.plans[0].clientId,null);
  assert.equal(state.plans[0].filingRevision,3);
});

test("client labels stay out of project data, guest lists, permissions and signed-out downloads",async t=>{
  const {add,post,list,send,db,visit}=await setup(t);
  const a=await add("Private Acorn"),b=await add("Private Cedar");
  const plan=createPlan("Public title","2027-01");
  plan.library={folders:[],items:[{id:"one",title:"Brief",filename:"Brief.txt",data:btoa("hello")}]};
  const save={action:"save",plan};
  const {slug}=await (await post(save)).json();
  const p="/workspace/plans/"+slug;
  const links=p+"/file-links";
  const {revision}=await (await send(links)).json();
  await db.prepare("INSERT INTO library_delivery VALUES(1,'approved')").run();
  await db.prepare("INSERT INTO members VALUES(?,?,'contributor',1)").bind(slug,staff).run();
  const {url}=await (await send(links,owner,{action:"create",revision,days:1,file:"one"})).json();
  const token=new URL(url).hash.slice(1);
  const before=async()=>db.prepare("SELECT * FROM projects JOIN members ON slug=project WHERE slug=? ORDER BY email").bind(slug).all();
  const snapshot=(await before()).results;
  const move={action:"filePlan",slug,filingRevision:0,...target(a)};
  const both=await Promise.all([post(move),post({...move,...target(b)})]);
  assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);
  const after=(await list()).plans[0];
  const other=after.clientId===a.id?b:a;
  assert.equal((await post({...move,...target(other),filingRevision:1})).status,200);
  assert.deepEqual((await before()).results,snapshot);
  assert.equal((await (await post(save)).json()).slug,slug);
  assert.equal((await list()).plans[0].clientId,other.id);
  const restricted=await list(staff);
  assert.equal(restricted.plans.length,1);
  for(const payload of [JSON.stringify(restricted),await (await post({action:"identity",withClients:true},staff)).text(),
    await (await send(p,staff)).text(),await (await visit("/s",{token})).text()])
    assert.doesNotMatch(payload,/Private Acorn|Private Cedar|filingRevision|"clients":|"clientId":/);
  assert.equal(await (await visit("/s",{token,index:0})).text(),"hello");
  const copy=await (await post({...save,...target(a)})).json();
  assert.notEqual(copy.slug,slug);
  assert.equal((await post({action:"filePlan",slug:copy.slug,filingRevision:1,...target(b)})).status,200);
  assert.equal((await post({...save,...target(a)})).status,409);
  assert.equal((await list()).plans.find(row=>row.slug===copy.slug).clientId,b.id);
});

test("base owner only, with current project ownership and no portal or unrelated partition crossover",async t=>{
  const {add,post,list,send,db,project}=await setup(t);
  const c=await add("Cobalt");
  const file={action:"filePlan",slug:"original",...target(c),filingRevision:0};
  for(const action of ["createClient","renameClient","removeClient","clientProject","filePlan","save"]){
    const input={...project(c),...file,action};
    assert.equal((await post(input,staff)).status,403);
    assert.equal((await send("/shared/api","guest@example.net",input,origin,"guest")).status,403);
    assert.equal((await send(route,owner,input,"https://untrusted.example")).status,403);
  }
  assert.equal((await workspaceAction({WORKSPACE_OWNER:owner,CLIENT:"other"},{email:owner},file)).status,403);
  for(const [slug,partition,active,role,enabled] of [["original","rudi",1,"owner",1],["outside","other",1,"owner",1],
    ["hidden","rudi",0,"owner",1],["disabled","rudi",1,"owner",0],["view-only","rudi",1,"viewer",1]]){
    const document=JSON.stringify(createPlan("Legacy","2027-01"));
    await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'r',?,?)")
      .bind(slug,partition,document,active).run();
    await db.prepare("INSERT INTO members VALUES(?,?,?,?)").bind(slug,owner,role,enabled).run();
    assert.equal((await post({...file,slug})).status,slug==="original"?200:409);
  }
  const ddl=readFileSync(new URL("../workspace.sql",import.meta.url),"utf8");
  for(const sql of ddl.trim().split(/;\n\n/))await db.prepare(sql).run();
  const {plans}=await list();
  assert.equal(plans.length,1);
  assert.equal(plans[0].clientId,c.id);
  assert.ok(plans[0].original);
});
