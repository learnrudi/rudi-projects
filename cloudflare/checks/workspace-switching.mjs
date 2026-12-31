import test from "node:test";
import assert from "node:assert/strict";
import {fleet} from "../release-fixture.mjs";
import {fixture,origin,owner} from "../workspace-fixture.mjs";
import {portalFixture} from "../portal-fixture.mjs";
import {recordMembership,verifiedWorkspace} from "../workspace-registration.mjs";

const identity={email:owner,issuer:"https://example.cloudflareaccess.com"};
const entry={name:"Studio",host:"studio.learnrudi.com",slug:"launch",project:"Launch",portfolio:0};
const api="/workspace/api";
const colleague="another@example.org";
const open=id=>"/workspace/spaces/"+id;

async function setup(t){
  const w=await fixture(undefined,{shared:"guests"});
  t.after(w.dispose);
  const run=async(sql,params)=>(await w.db.prepare(sql).bind(...params).all()).results;
  const register=(item=entry,apply=true)=>recordMembership(run,identity,item,apply);
  const list=async(email=owner)=>(await w.send(api,email,{action:"list"})).json();
  const view=(id,email=owner)=>w.send(api,email,{action:"workspace",id});
  return {...w,run,register,list,view};
}

test("release checks preserve and detect concurrent changes to workspace membership",async t=>{
  const {base,run}=fleet(t);
  const query=async(sql,params)=>base.db.prepare(sql).all(...params);
  await recordMembership(query,identity,entry,true);
  base.onSwitch=()=>base.db.exec("UPDATE workspace_memberships SET enabled=0");
  await assert.rejects(run(true,"test",true),/memberships/);
  assert.equal(base.version,"before");
  assert.equal(base.db.prepare("SELECT enabled FROM workspace_memberships").get().enabled,0);
});

test("only verified independent editors for this owner and issuer qualify",()=>{
  const base={...identity,workspace:"online",audience:"pilot",db:"primary"};
  const site={target:{...entry,client:"studio"},reviewed:true,previous:"v1",prior:{deployed:"v1",digest:"profile"},
    operator:identity,receipt:{issuer:identity.issuer,db:"studio",editorAud:"editor",viewerAud:"view"}};
  assert.deepEqual(verifiedWorkspace(site.target,base,site),entry);
  for(const receipt of [{issuer:"other"},{editorAud:"pilot"},{editorAud:"online"},{editorAud:"view"},
    {db:"primary"},{pendingProject:"pending"}])
    assert.throws(()=>verifiedWorkspace(site.target,base,{...site,receipt:{...site.receipt,...receipt}}));
  for(const patch of [{operator:{email:colleague}},{previous:"changed"},{reviewed:false}])
    assert.throws(()=>verifiedWorkspace(site.target,base,{...site,...patch}));
  for(const patch of [{slug:"other"},{client:"other"},{host:"another.learnrudi.com"}])
    assert.throws(()=>verifiedWorkspace({...site.target,...patch},base,site));
});

test("registration is explicit, idempotent and cannot overwrite an existing membership",async t=>{
  const {register,list,run,send,view}=await setup(t);
  await assert.rejects(register({...entry,host:"rudi.learnrudi.com"}),/Invalid workspace destination/);
  assert.equal(await register(entry,false),"planned");
  assert.equal((await list()).workspaces,undefined);
  assert.equal(await register(),"registered");
  assert.equal(await register(),"current");
  const {project,...organization}=entry;
  assert.equal(await register(organization),"current");
  assert.deepEqual(await run("SELECT project FROM workspace_memberships",[]),[{project:""}]);
  // An older directory can still contain a project label. It must remain private.
  await run("UPDATE workspace_memberships SET project=?",[project]);
  assert.equal(await register(organization),"current");
  await assert.rejects(register({...entry,project:"New label"}));
  await assert.rejects(register({...entry,host:"second.learnrudi.com",name:"STUDIO"}));
  const [{id,name}]=(await list()).workspaces;
  assert.equal(name,entry.name);
  const added=await send(api,owner,{action:"createClient",name});
  assert.equal(added.status,201);
  const {clients,workspaces}=await list();
  assert.deepEqual(workspaces,[{id,name}]);
  assert.notEqual(clients[0].id,id);
  assert.equal((await view(clients[0].id)).status,403);
  assert.equal((await view(id)).status,403);
  assert.doesNotMatch(JSON.stringify(await list()),/Launch|studio\.learnrudi\.com/);
  const path=open(id);
  const handoff=await send(path);
  assert.equal(handoff.status,302);
  assert.equal(handoff.headers.get("location"),"https://studio.learnrudi.com/projects/workspace/home");
  assert.equal(await handoff.text(),"");
  assert.deepEqual(await run("SELECT project FROM workspace_memberships",[]),[{project}]);
  assert.equal((await send(path+"/portfolio")).headers.get("location"),"https://studio.learnrudi.com/projects/portfolio/gantt");
  assert.equal((await send(path+"/project?next=elsewhere")).status,404);
  assert.equal((await send(path+"/project",owner,{})).status,404);
  const response=await send(path+"/project");
  assert.equal(response.status,302);
  assert.equal(response.headers.get("location"),"https://studio.learnrudi.com/projects/workspace/project");
  assert.equal(response.headers.get("referrer-policy"),"no-referrer");
  assert.match(response.headers.get("cache-control"),/no-store/);
  assert.equal(response.headers.get("set-cookie"),null);
  await run("UPDATE workspace_memberships SET enabled=0 WHERE id=?",[id]);
  await assert.rejects(register());
  assert.equal((await list()).workspaces,undefined);
  assert.equal((await view(id)).status,403);
  assert.equal((await send(path)).status,404);
  assert.equal((await send(path+"/project")).status,404);
});

test("guests, staff, wrong audiences, stale issuers and corrupt destinations have no switch",async t=>{
  const {register,list,view,send,visit,run}=await setup(t);
  await register({...entry,portfolio:1});
  const [{id}]=(await list()).workspaces;
  const path=open(id);
  assert.equal((await send(path+"/portfolio")).headers.get("location"),"https://studio.learnrudi.com/projects/portfolio/gantt");
  assert.equal((await list(colleague)).workspaces,undefined);
  assert.equal((await view(id,colleague)).status,403);
  assert.equal((await send("/shared/api","guest@outside.net",{action:"workspace",id},origin,"guests")).status,403);
  assert.equal((await send(api,owner,{action:"registerWorkspace",...entry})).ok,false);
  for(const route of [path,path+"/project",path+"/portfolio"]){
    assert.equal((await send(route,"")).status,401);
    assert.equal((await send(route,colleague)).status,404);
    for(const aud of ["pilot","guests","editor"])assert.equal((await send(route,owner,undefined,origin,aud)).status,401);
    assert.equal((await visit(route)).status,404);
  }
  await run("UPDATE workspace_memberships SET issuer=? WHERE id=?",["https://other.cloudflareaccess.com",id]);
  assert.equal((await view(id)).status,403);
  for(const host of ["project-files.learnrudi.com","rudi-projects.learnrudi.com","studio.learnrudi.com.example.com",
    "workspace.learnrudi.com","rudi.learnrudi.com",
    "bad/route.learnrudi.com","evil.com?x=.learnrudi.com","portal@studio.learnrudi.com","a.b.learnrudi.com"]){
    await run("UPDATE workspace_memberships SET host=?,issuer=? WHERE id=?",[host,identity.issuer,id]);
    assert.equal((await list()).workspaces,undefined);
    assert.equal((await send(path+"/project")).status,404);
  }
  for(const slug of ["../shared","launch?token=bad","launch#data","projects","//other","%2Fetc"]){
    await run("UPDATE workspace_memberships SET host=?,slug=? WHERE id=?",[entry.host,slug,id]);
    assert.equal((await send(path+"/project")).status,404);
  }
});

test("switching preserves the portal's independent audience, membership checks and storage",async t=>{
  const {register,list,send,db}=await setup(t);
  const portal=await portalFixture({mail:false});
  t.after(portal.dispose);
  await register({...entry,host:new URL(portal.origin).hostname,slug:portal.slug});
  const [{id}]=(await list()).workspaces;
  const link=await send(open(id));
  const dest=new URL(link.headers.get("location"));
  for(const site of ["https://workspace.learnrudi.com","https://rudi.learnrudi.com"]){
    const handoff=await send(open(id),owner,undefined,site,"online",undefined,undefined,site);
    assert.equal(handoff.status,302);
    assert.equal(handoff.headers.get("location"),dest.href);
  }
  assert.equal(dest.origin,portal.origin);
  assert.equal(dest.pathname,"/projects/workspace/home");
  assert.equal((await portal.send(dest.pathname+"?next=elsewhere")).status,404);
  assert.equal((await portal.send(dest.pathname,owner,{})).status,405);
  for(const audience of ["view","guest"])assert.equal((await portal.send(dest.pathname,owner,undefined,audience)).status,401);
  assert.equal((await portal.send(dest.pathname,owner,undefined,"online")).status,401);
  assert.equal((await portal.send(dest.pathname,colleague)).status,403);
  const active=await portal.send(dest.pathname,owner);
  assert.equal(active.status,200);
  assert.match(await active.text(),/id="workspaceData"/);
  assert.match(active.headers.get("cache-control"),/no-store/);
  assert.equal((await portal.send(portal.editor,owner)).status,200);
  await portal.db.prepare(`INSERT INTO projects(slug,client,revision,document,active)
    SELECT 'training',client,'v2',json_set(document,'$.name','Private training'),1 FROM projects WHERE slug=?`)
    .bind(portal.slug).run();
  await portal.db.prepare("INSERT INTO members VALUES('training',?,'owner',1)").bind(owner).run();
  assert.match(await (await portal.send(dest.pathname)).text(),/Private training/);
  assert.equal((await portal.send("/projects/workspace/project")).headers.get("location"),portal.editor);
  assert.doesNotMatch(JSON.stringify(await list()),/Private training|Launch|studio-launch/);
  await portal.db.prepare("UPDATE members SET enabled=0 WHERE email=? AND project=?").bind(owner,portal.slug).run();
  assert.equal((await portal.send(dest.pathname,owner)).status,403);
  assert.equal((await portal.send("/projects/workspace/project")).status,403);
  assert.equal((await portal.send("/projects/portfolio/gantt")).status,403);
  assert.equal((await portal.send(portal.view,portal.viewers[0],undefined,"view")).status,200);
  assert.equal(await db.prepare("SELECT COUNT(*) FROM projects").first("COUNT(*)"),0);
});
