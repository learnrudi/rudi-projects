import test from "node:test";
import assert from "node:assert/strict";
import {realpathSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,symlinkSync,rmSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {inviteBindings,inviteFrom,workspaceFrom} from "../invite-sender.mjs";
import {verifyBindings} from "../deploy.mjs";
import {fleet} from "../release-fixture.mjs";
import {registeredClients} from "../journal.mjs";
import {effectiveTabs} from "../permissions.mjs";
import {accessSnapshot} from "../release-access.mjs";
import {sqliteAdapter} from "../relationships-drill.mjs";
import {upgradeD1Schema} from "../schema-upgrades.mjs";
import {onboardingSchema} from "../relationships-inventory.mjs";
import {builtInTabs,createPlan,withCapabilities} from "../../src/plan.mjs";
import {portalTabs} from "../portal-profile.mjs";
import {signature} from "../client-access.mjs";
import {profileStatement} from "../profile-schema.mjs";
import {reviewedSnapshot,prepareReviewed,applyReviewed} from "../reviewed-release.mjs";
import {checkRecipe} from "../reviewed-build.mjs";
import {createHash} from "node:crypto";

// Avoid printing simulated publication messages in release logs.
test.beforeEach(t=>t.mock.method(console,"log",()=>{}));

test("discover standard journals only, rejecting missing or ambiguous records",t=>{
  const root=mkdtempSync(join(tmpdir(),"projects-registry-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file=name=>join(root,name);
  writeFileSync(file("one.json"),"{}");
  assert.throws(()=>registeredClients(root),/Missing RUDI/);
  for(const name of ["rudi.json","two.json","ignored.tmp","rudi.lock"])writeFileSync(file(name),"{}");
  assert.deepEqual(registeredClients(root),["rudi","one","two"]);
  symlinkSync(file("one.json"),file("other.json"));
  assert.throws(()=>registeredClients(root),/Unexpected launch/);
});

const records=({db})=>["projects","members","project_tab_access"].map(table=>db.prepare("SELECT * FROM "+table).all());
test("a release must preserve the verified Relationships ledger, feature state and access",async t=>{
  const {base:{db,target}}=fleet(t);
  const run=async(sql,params=[])=>db.prepare(sql).all(...params);
  const snapshot=async()=>accessSnapshot(run,target,"owner@learnrudi.com");
  const initial=await snapshot();
  await upgradeD1Schema(sqliteAdapter(db),"rudi");
  const ready=await snapshot();
  assert.notEqual(initial.access,ready.access);
  db.exec("UPDATE relationship_settings SET enabled=1");
  assert.notEqual(ready.access,(await snapshot()).access);
  db.exec("DROP TRIGGER relationship_receipts_no_delete");
  await assert.rejects(snapshot(),/Unverified Relationships schema/);
});
test("registered releases pin per-store D1 history and refuse a return to an untracked store",async t=>{
  const {base,one,run,writes,anchor}=fleet(t);
  await run();
  const prior=base.data.resources.releaseSchema,count=writes.length;
  await upgradeD1Schema(sqliteAdapter(base.db),"rudi");
  console.log.mock.resetCalls();
  const [preview,peer]=await run(false);
  const versions=console.log.mock.calls.map(call=>call.arguments).filter(args=>args[1]==="D1 version");
  assert.deepEqual(versions.find(args=>args[0]===base.target.worker),[base.target.worker,"D1 version",3,"pending","none"]);
  assert.deepEqual(versions.find(args=>args[0]===one.target.worker),[one.target.worker,"D1 version",0,"pending","1,2,3"]);
  assert.equal(preview.ledger.version,3);
  assert.deepEqual(preview.ledger.applied.map(r=>r.outcome),["applied","applied","applied"]);
  assert.equal(peer.ledger,undefined);
  assert.equal(preview.status,"planned");
  assert.equal(peer.status,"current");
  assert.equal(writes.length,count);
  assert.equal(base.data.resources.releaseD1,undefined);
  assert.equal((await run())[0].status,"published");
  assert.notEqual(base.data.resources.releaseSchema,prior);
  assert.deepEqual(base.data.resources.releaseD1,preview.ledger);
  assert.deepEqual(anchor.state.releaseD1,preview.ledger);
  assert.equal(one.data.resources.releaseD1,undefined);
  assert.equal((await run())[0].status,"current");
  const before=writes.length;
  base.db.exec("DROP TABLE initiative_version_records; DROP TABLE relationship_receipts; DROP TABLE relationship_events; DROP TABLE relationship_records; "+
    "DROP TABLE relationship_migrations; DROP TABLE relationship_settings");
  await assert.rejects(run(),/Installed D1 history/);
  assert.equal(writes.length,before);
});
test("publish once, update every registered Worker, preserve branding and grants, retry without writing",async t=>{
  const {run,writes,clients,one}=fleet(t);
  const before=clients.map(records);
  assert.deepEqual((await run(false)).map(e=>e.status),["planned","planned","planned"]);
  assert.deepEqual(writes,[]);
  assert.deepEqual((await run()).map(e=>e.status),["published","published","published"]);
  assert.deepEqual(clients.map(records),before);
  assert.equal(clients[0].db.prepare("SELECT count(*) AS n FROM plan_sources").get().n,0);
  assert.equal(clients[0].db.prepare("SELECT count(*) AS n FROM plan_github").get().n,0);
  assert.equal(clients[0].db.prepare("SELECT count(*) n FROM agent_pilots").get().n,0);
  assert.equal(clients[0].db.prepare("SELECT count(*) n FROM agent_devices").get().n,0);
  for(const client of clients.slice(1))
    assert.equal(client.db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name GLOB 'agent_*'").get().n,0);
  for(const client of clients){
    assert.deepEqual(client.config,client.candidate);
    assert.equal(client.version,"v1");
    assert.equal(client.data.resources.workerTag,"v1");
    assert.equal(client.data.previousEditor.version,"before");
  }
  const count=writes.length;
  assert.deepEqual((await run()).map(e=>e.status),["current","current","current"]);
  assert.equal(writes.length,count);
  const layout=()=>one.db.prepare("SELECT layout FROM original_tab_layouts").get().layout;
  const first=layout();
  const keys=["overview","tasks","custom-original","custom-new"];
  assert.deepEqual(effectiveTabs(keys,null,first),keys.slice(0,3));
  assert.deepEqual(effectiveTabs(keys,'["tasks"]',first),["tasks"]);
  assert.deepEqual(effectiveTabs(keys,"[]",first),[]);
  one.db.exec(`UPDATE projects SET document=json_insert(document,'$.tabs[#]',
    json('{"id":"custom-new","visible":true,"items":[],"name":"New"}'))`);
  await run(true,"next version");
  assert.equal(layout(),first);
  assert.ok(clients.every(client=>client.version==="v2"));
});

test("a base-only publication never stages, changes or migrates other organizations",async t=>{
  const {run,base,one,two}=fleet(t,{guests:true});
  const results=await run(true,"base update",true);
  assert.deepEqual(results,[{worker:base.target.worker,status:"published"}]);
  assert.equal(base.data.resources.sharedApp,"guest");
  for(const site of [one,two]){
    assert.equal(site.staged,0);
    assert.equal(site.version,"before");
    assert.equal(site.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='original_tab_layouts'").get().n,0);
  }
});

test("a base-only sender upgrade preserves guest access, verifies the previous version and persists on later releases",async t=>{
  const {run,base,one,two,writes}=fleet(t,{guests:true});
  await run(true,"guest",true);
  const previous=structuredClone(base.config.bindings);
  const before=records(base);
  writes.length=0;
  await run(false,"invites",true,true);
  assert.deepEqual(writes,[]);
  assert.deepEqual(base.config.bindings,previous);
  await run(true,"invites",true,true);
  assert.deepEqual(records(base),before);
  assert.deepEqual(base.config.bindings,[...previous,...inviteBindings(workspaceFrom)]);
  assert.equal(base.data.resources.inviteFrom,workspaceFrom);
  assert.equal(one.staged+two.staged,0);
  assert.equal((await run(false,"invites",true))[0].status,"current");
  await run(true,"next");
  assert.deepEqual(base.config.bindings,[...previous,...inviteBindings(workspaceFrom)]);
  for(const site of [one,two])assert.ok(!site.config.bindings.some(b=>b.type==="send_email"||b.name==="INVITE_FROM"));
});

test("an existing sender rotates only with the scoped invitation release and rolls back safely",async t=>{
  const {run,base,one,two}=fleet(t,{guests:true,legacyMail:true});
  const prior=structuredClone(base.config.bindings.slice(0,-2));
  const legacy=structuredClone(base.config.bindings);
  await run(false,"upgrade",true,true);
  assert.deepEqual(base.config.bindings,legacy);
  base.wrongCode=true;
  await assert.rejects(run(true,"upgrade",true,true),/Previous Worker confirmed/);
  assert.equal(base.data.resources.inviteFrom,inviteFrom);
  assert.deepEqual(base.config.bindings,legacy);
  base.wrongCode=false;
  await run(true,"upgrade",true,true);
  assert.equal(base.data.resources.inviteFrom,workspaceFrom);
  assert.deepEqual(base.config.bindings,[...prior,...inviteBindings(workspaceFrom)]);
  assert.equal((await run(false,"upgrade",true))[0].status,"current");
  assert.equal(one.staged+two.staged,0);
  assert.throws(()=>inviteBindings("unapproved@example.org"));
});

test("mail setup requires the verified sender, guest sign-in, scoped bindings and a base-only release",async t=>{
  for(const change of [f=>f.sender.enabled=false,f=>f.sender.name="other.example",
    f=>f.dns.status="pending",f=>f.dns.errors.push({code:"conflict"}),f=>delete f.base.data.sharedAccess]){
    const f=fleet(t,{guests:true});
    change(f);
    await assert.rejects(f.run(true,"sender",true,true));
    assert.deepEqual(f.writes,[]);
  }
  const f=fleet(t,{guests:true});
  await assert.rejects(f.run(true,"mail",false,true),/base release/);
  assert.deepEqual(f.writes,[]);
  for(const mutation of [{allowed_sender_addresses:[]},{allowed_sender_addresses:[inviteFrom,"other@client.example"]},
    {destination_address:"other@client.example"},{allowed_destination_addresses:["other@client.example"]}]){
    const actual=inviteBindings();
    Object.assign(actual[1],mutation);
    assert.throws(()=>verifyBindings(actual,inviteBindings()));
  }
  f.base.wrongCode=true;
  await assert.rejects(f.run(true,"mail",true,true),/Previous Worker confirmed/);
  assert.equal(f.base.version,"before");
  assert.equal(f.base.data.resources.inviteFrom,undefined);
});

test("guest sign-in is opt-in for base only, survives releases and preserves guest limits",async t=>{
  const {run,writes,clients,base}=fleet(t,{guests:true});
  const audience=c=>c.config.bindings.find(b=>b.name==="SHARED_AUD")?.text;
  const email="guest@client.example";
  const slug="w-"+"1".repeat(64);
  base.db.prepare("INSERT INTO projects SELECT ?,'rudi-online',revision,document,active,edited_by,edited_at FROM projects")
    .run(slug);
  base.db.prepare("INSERT INTO workspace_invites VALUES (?,?,?,'viewer','accepted',0)").run(slug,email,"sample");
  base.db.prepare("INSERT INTO members VALUES (?,?,'viewer',1)").run(slug,email);
  base.db.prepare("INSERT INTO project_tab_access VALUES (?,?,NULL,?,1,'owner','today')").run(slug,email,'["overview"]');
  const before=records(base);
  await run(false);
  assert.deepEqual(writes,[]);
  assert.equal(audience(base),undefined);
  await run();
  assert.deepEqual(clients.map(audience),["shared",undefined,undefined]);
  assert.equal(base.data.resources.sharedApp,"guest");
  assert.deepEqual((await run()).map(row=>row.status),["current","current","current"]);
  await run(true,"new code");
  assert.deepEqual(records(base),before);
  assert.ok(!writes.some(path=>path.startsWith("/access/")));
  delete base.data.sharedAccess;
  await assert.rejects(run(),/guest registration/);
});

test("unapproved guest sign-in fails preflight, and a bad first release restores the original bindings",async t=>{
  for(const mutate of [
    f=>f.guestApp.allowed_idps.push("other"),
    f=>f.guestApp.domain=f.base.target.host+"/workspace",
    f=>f.guestRule.include=[{everyone:{}}],
    f=>f.guestRule.decision="bypass",
    f=>f.guestApp.aud=f.base.data.sharedAccess.audience="workspace",
    f=>delete f.base.data.sharedAccess
  ]){
    const f=fleet(t,{guests:true});
    mutate(f);
    await assert.rejects(f.run());
    assert.deepEqual(f.writes,[]);
  }
  const {run,base}=fleet(t,{guests:true});
  base.wrongCode=true;
  await assert.rejects(run(),/Previous Worker confirmed/);
  assert.equal(base.version,"before");
  assert.equal(base.data.resources.sharedApp,undefined);
  assert.equal(base.config.bindings.some(b=>b.name==="SHARED_AUD"),false);
  base.wrongCode=false;
  await run();
  assert.equal(base.data.resources.sharedApp,"guest");
});

test("an unpromoted guest upload is distinct from live bindings before, during and after a release",async t=>{
  const {base,run,writes}=fleet(t,{guests:true});
  base.latest="paused";
  base.candidate=structuredClone(base.config);
  base.candidate.bindings.push({name:"SHARED_AUD",type:"plain_text",text:"shared"});
  assert.equal((await run(false,"worker",true))[0].status,"planned");
  assert.equal(base.version,"before");
  assert.deepEqual(writes,[]);
  base.config.bindings.push({name:"unknown",type:"plain_text",text:"unexpected"});
  await assert.rejects(run(true,"worker",true),/Unrecognized Worker bindings/);
  assert.deepEqual(writes,[]);
  base.config.bindings.pop();
  assert.equal((await run(true,"worker",true))[0].status,"published");
  assert.equal(base.switches,1);
  assert.equal(base.config.bindings.find(b=>b.name==="SHARED_AUD").text,"shared");
  assert.equal((await run(false,"worker",true))[0].status,"current");
});

test("a staged upload can differ from live traffic but cannot mask an unexpected active version",async t=>{
  const {run,one,writes}=fleet(t);
  one.latest="unpublished";
  assert.equal((await run(false))[1].status,"planned");
  one.latest="before";
  one.version="unknown";
  await assert.rejects(run(),/Recorded Worker version changed/);
  assert.deepEqual(writes,[]);
});

test("database-only releases rerun the schema without switching versions",async t=>{
  const {run,one}=fleet(t);
  await run();
  one.data.resources.releaseSchema="older";
  assert.deepEqual((await run()).map(e=>e.status),["current","published","current"]);
  assert.equal(one.switches,1);
  assert.equal(one.staged,1);
  assert.deepEqual((await run()).map(e=>e.status),["current","current","current"]);
});

test("a client from before tab controls upgrades without replacing members",async t=>{
  const {run,two}=fleet(t);
  two.db.exec("DROP TABLE project_tab_access");
  const before=two.db.prepare("SELECT * FROM members").all();
  await run();
  assert.deepEqual(two.db.prepare("SELECT * FROM members").all(),before);
  assert.deepEqual(two.db.prepare("SELECT * FROM project_tab_access").all(),[]);
});

test("all targets pass preflight before any changes, including custom deployments and drift",async t=>{
  for(const change of [
    f=>f.domains.push({hostname:"missing-projects.learnrudi.com"}),
    f=>f.domains.push({hostname:"missing.learnrudi.com",service:"missing-workspace"}),
    f=>f.one.data.resources.resourceStyle="workspace",
    f=>f.one.data.resources.resourceStyle="unknown",
    f=>f.two.config.bindings.push({type:"plain_text",name:"CUSTOM_VIEWER",text:"1"}),
    f=>f.two.policy.include.pop(),
    f=>f.two.data.projects[0].live=false,
    f=>f.two.version="foreign",
    f=>f.two.data.projects.push({slug:"missing",live:true,seeded:true}),
    f=>f.one.data.resources.db="two",
    f=>f.two.db.exec("UPDATE projects SET client='other'")
  ]){
    const f=fleet(t);
    change(f);
    await assert.rejects(f.run());
    assert.deepEqual(f.writes,[]);
  }
});

test("failed verification restores only that Worker, leaves later clients untouched and supports retry",async t=>{
  const {run,one,two,base}=fleet(t);
  one.wrongCode=true;
  await assert.rejects(run(),/Previous Worker confirmed/);
  assert.equal(base.version,"v1");
  assert.equal(one.version,"before");
  assert.equal(one.latest,"v1");
  assert.equal(one.data.resources.workerTag,"before");
  assert.equal(one.data.resources.build,"old");
  assert.equal(two.staged,0);
  one.wrongCode=false;
  assert.deepEqual((await run()).map(e=>e.status),["current","published","published"]);
  assert.equal(base.switches,1);
});

test("concurrent revocation pauses rollout and rollback never re-enables access",async t=>{
  const {run,one,two}=fleet(t);
  one.onSwitch=()=>one.db.exec("UPDATE members SET enabled=0 WHERE email='limited@example.org'");
  await assert.rejects(run(),/tab access changed/);
  assert.equal(one.version,"before");
  assert.equal(one.db.prepare("SELECT enabled FROM members WHERE email='limited@example.org'").get().enabled,0);
  assert.equal(two.staged,0);
});

test("refuse a staged build with additional bindings before changing traffic",async t=>{
  const {run,one,two}=fleet(t);
  one.extraBinding=true;
  await assert.rejects(run(),/Unrecognized Worker bindings/);
  assert.equal(one.version,"before");
  assert.equal(two.staged,0);
});

test("a missing permissions table after upgrade blocks the entire next release",async t=>{
  const {run,clients,two,writes}=fleet(t);
  await run();
  const count=writes.length;
  two.db.exec("DROP TABLE project_tab_access");
  await assert.rejects(run(true,"upgrade"),/permission tables are missing/);
  assert.equal(writes.length,count);
  assert.ok(clients.every(c=>c.version==="v1"));
});

test("a changed profile link during publication stops the release without reverting grants",async t=>{
  const {run,one}=fleet(t);
  one.onSwitch=()=>one.db.exec(`INSERT OR IGNORE INTO project_signin_links(project,email,member,link_id)
    SELECT project,email,'Example','fresh' FROM members WHERE email='limited@example.org'`);
  await assert.rejects(run(),/profile links/);
  assert.equal(one.version,"before");
  assert.equal(one.db.prepare("SELECT count(*) n FROM project_signin_links").get().n,1);
});

test("changed implicit access is caught even if memberships and explicit choices match",async t=>{
  const {run,one}=fleet(t);
  one.onSwitch=()=>one.db.exec("UPDATE original_tab_layouts SET layout='[]'");
  await assert.rejects(run(),/tab access changed/);
  assert.equal(one.version,"before");
});

test("the release check keeps a tool turned on later out of implicit access",async()=>{
  const db=new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql",import.meta.url),"utf8"));
  const run=async(sql,params=[])=>db.prepare(sql).all(...params);
  const target={client:"example",slug:"example-plan"};
  for(const [type,added] of [["campaign","deliverables"],["project","outreach"],["role","outreach"]]){
    db.exec("DELETE FROM original_tab_layouts; DELETE FROM members; DELETE FROM projects");
    const {tabs,...plan}=createPlan("Example","2026-12",type);
    const original=builtInTabs(plan);
    const both=withCapabilities({...plan,tabs:original},["deliverables","outreach"]);
    assert.ok(both.tabs.length>original.length,added);
    db.prepare("INSERT INTO projects(slug,client,revision,active,document) VALUES (?,?,'r1',1,?)")
      .run(target.slug,target.client,JSON.stringify(both));
    db.prepare("INSERT INTO members VALUES (?,'viewer@example.org','viewer',1)").run(target.slug);
    // Implicit access must match a plan whose original tabs were recorded at the first upgrade.
    const snapshots=()=>Promise.all([true,false].map(reference=>accessSnapshot(run,target,"owner@example.org",{reference})));
    const implicit=await snapshots();
    db.prepare("INSERT INTO original_tab_layouts VALUES (?,?)").run(target.slug,JSON.stringify(original));
    assert.deepEqual(implicit,await snapshots(),type);
  }
  db.close();
});

test("the release check follows a plan's own tools when it has no saved layout",async()=>{
  const db=new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql",import.meta.url),"utf8"));
  const run=async(sql,params=[])=>db.prepare(sql).all(...params);
  const target={client:"example",slug:"example-plan"};
  const plan=createPlan("Example","2026-12","campaign");
  assert.equal(plan.tabs,undefined);
  db.prepare("INSERT INTO projects(slug,client,revision,active,document) VALUES (?,?,'r1',1,?)")
    .run(target.slug,target.client,JSON.stringify(plan));
  db.prepare("INSERT INTO members VALUES (?,'viewer@example.org','viewer',1)").run(target.slug);
  db.prepare("INSERT INTO project_tab_access VALUES (?,'viewer@example.org',NULL,'[]',1,'owner','date')").run(target.slug);
  // Only the plan's tools differ. The revision stays the same so that the tab list alone decides the result.
  const snapshots=(document,tab)=>{
    db.prepare("UPDATE projects SET document=?").run(JSON.stringify(document));
    db.prepare("UPDATE project_tab_access SET tabs=?").run(JSON.stringify([tab]));
    return Promise.all([true,false].map(reference=>accessSnapshot(run,target,"owner@example.org",{reference})));
  };
  for(const [tools,changed] of [[["outreach"],[]],[["deliverables","outreach"],["deliverables"]],
    [["deliverables"],["deliverables","prospects"]]])for(const tab of ["overview","deliverables","prospects"]){
    const before=await snapshots(plan,tab);
    const after=await snapshots(withCapabilities(plan,tools),tab);
    for(const i of [0,1])assert.equal(before[i].access!==after[i].access,changed.includes(tab),tools.join(" and ")+", shared "+tab);
  }
  db.close();
});

test("only a pinned private build recipe can join the shared release",t=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),"reviewed-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const file="live/test.mjs";
  const files={[file]:createHash("sha256").update("approved").digest("hex")};
  const site={directory:root,files};
  assert.throws(()=>checkRecipe(site));
  mkdirSync(join(root,"live"));
  writeFileSync(join(root,file),"approved");
  checkRecipe(site);
  writeFileSync(join(root,file),"changed");
  assert.throws(()=>checkRecipe(site),/recipe changed/);
});

test("reviewed site keeps separate identities, custom bindings, files and all saved viewer choices",async()=>{
  const email="owner@example.org",client="studio",slug="sample",host="studio.learnrudi.com";
  const target={host,client,slug,worker:client,database:client,bucket:client};
  const viewers=["default","hidden","tasks"].map((name,i)=>({project:slug,email:name+"@example.org",
    member:i?"Alias":null,tabs:[null,"[]",'["tasks"]'][i],revision:i+1}));
  const records={projects:[{slug,client,revision:"r",active:1}],members:[{project:slug,email,enabled:1,role:"owner"}],
    plan_ids:[{project:slug,plan_id:1}],viewer_access:viewers,project_signin_links:[],sqlite_schema:[]};
  const run=sql=>sql.includes("FROM sqlite_master")?[{type:"table",sql:profileStatement}]:records[sql.match(/FROM (\w+)/)[1]];
  const rule=(id,list)=>({id,decision:"allow",include:list.map(email=>({email:{email}}))});
  const app=(id,domain)=>({id,domain,aud:id,type:"self_hosted",app_launcher_visible:false,policies:[{id}]});
  const main=app("view",host),editor=app("owner",host+"/projects");
  const emails=viewers.map(row=>row.email);
  const issuer="https://test.cloudflareaccess.com";
  const receipt={key:signature(["test",email,"domain",target,"initial"]),previous:"initial",issuer,editorApp:"owner",
    ownerPolicy:"owner",viewerAud:"view",editorAud:"owner",viewerRoster:signature(emails),db:"db",bucketCreated:"date",
    viewerFingerprint:signature(["view","view",null,null,"view",emails])};
  const digest=createHash("sha256").update("pdf").digest("hex");
  let version="old",saved,failReadback=true;
  const site={target,receipt,prior:{deployed:"old",build:"old"},defaults:["overview","tasks","library"],
    pdf:{"/sample/library/guide.pdf":digest},source:"branded",build:"new",save:changes=>{saved=changes}};
  const profile=JSON.stringify({version:1,host,slug,client,meetings:[],pdf:site.pdf,
    review:{tabs:Object.fromEntries(portalTabs.map(k=>[k,"view"])),
      workspace:{documents:[{url:"https://"+host+"/sample/library/guide.pdf"}]}}});
  site.digest=createHash("sha256").update(profile).digest("hex");
  const bindings=[{type:"d1",name:"DB",id:"db"} ,{type:"r2_bucket",name:"FILES",bucket_name:client},
    ...Object.entries({ACCESS_ISSUER:issuer,ACCESS_AUD:"owner",VIEW_AUD:"view",WORKSPACE_OWNER:email})
      .map(([name,text])=>({name,text,type:"plain_text"}))];
  const api=async(path,{body,method,binary}={})=>{
    if(path.endsWith("/query")){
      assert.match(body.sql,/^SELECT /);
      return [{success:true,results:run(body.sql)}];
    }
    if(path.endsWith("/versions")){
      assert.equal(await body.get("worker.mjs").text(),"branded");
      assert.equal(JSON.parse(body.get("metadata")).bindings.at(-1).text,site.digest);
      return {id:"new"};
    }
    if(path.endsWith("/deployments")){version=body.versions[0].version_id;return {}}
    assert.equal(method,undefined);
    if(binary&&path.endsWith(site.digest+".json"))return Buffer.from(profile);
    if(binary)return Buffer.from(path.includes("/objects/")?"pdf":failReadback?"mismatch":"branded");
    if(path.startsWith("/zones?")&&path.endsWith("&name=learnrudi.com"))return [{id:"zone",name:"learnrudi.com",status:"active",account:{id:"test"}}];
    if(path.endsWith("/routes"))return [];
    if(path.startsWith("/access/apps?"))return [main,editor];
    if(path==="/access/apps/view")return main;
    if(path==="/access/apps/owner")return editor;
    if(path.startsWith("/access/apps/view/policies"))return [rule("view",emails)];
    if(path.startsWith("/access/policies/"))return rule("owner",[email]);
    if(path==="/workers/scripts")return [{id:client,etag:version}];
    if(path==="/workers/domains")return [{id:"domain",hostname:host,service:client}];
    if(path.endsWith("/schedules"))return {schedules:[]};
    if(path.endsWith("/settings"))return {bindings};
    if(path.endsWith("/subdomain"))return {enabled:false,previews_enabled:false};
    if(path.includes("/versions/")){
      const id=path.split("/").pop();
      const current=id==="new"?[...bindings,{name:"PORTAL_DIGEST",type:"plain_text",text:site.digest}]:bindings;
      return {id,resources:{script:{etag:id},bindings:current,script_runtime:{compatibility_date:"2026-08-01"}}};
    }
    if(path.includes("deployments?"))return {deployments:[{versions:[{version_id:version,percentage:100}]}]};
    if(path.startsWith("/d1/database?"))return [{name:client,uuid:"db"}];
    if(path==="/r2/buckets")return {buckets:[{name:client,creation_date:"date"}]};
    if(path.endsWith("/managed"))return {enabled:false};
    if(path.endsWith("/custom"))return {domains:[]};
    throw Error(path);
  };
  const request=url=>Response.redirect(issuer+"/login?kid="+(url.includes("/projects/")?"owner":"view"),302);
  const prepare=()=>prepareReviewed({api,email,account:"test"},site,issuer,request);
  const original=structuredClone(records);
  assert.deepEqual(await onboardingSchema(run,receipt,client),{});
  const entry=await prepare();
  assert.equal(entry.before.configured,2);
  assert.equal(version,"old");
  await assert.rejects(applyReviewed(entry),/Previous Worker confirmed/);
  assert.equal(version,"old");
  assert.equal(saved,undefined);
  assert.deepEqual(records,original);
  failReadback=false;
  await applyReviewed(entry);
  assert.equal(saved.releaseVersion,"new");
  assert.deepEqual(records,original);
  site.prior={deployed:"new",workerTag:"new",build:"new",digest:site.digest};
  assert.equal((await prepare()).change,false);
  viewers[0].tabs='["private"]';
  await assert.rejects(reviewedSnapshot(run,site,email),/Unverified/);
  viewers.pop();
  await assert.rejects(prepare(),/sign-ins differ/);
});

test("never roll back over a concurrent deployment",async t=>{
  const {run,one,two}=fleet(t);
  one.onSwitch=()=>{one.version="unrelated"};
  await assert.rejects(run(),/Could not confirm recovery/);
  assert.equal(one.switches,1);
  assert.equal(one.version,"unrelated");
  assert.equal(two.staged,0);
});

test("a reviewed portal accepts only recorded private projects with the original owner",async()=>{
  const email="owner@example.org",client="example";
  const site={target:{client,slug:"reviewed"},receipt:{viewerRoster:signature([])},defaults:[]};
  const rows={projects:[],members:[],plan_ids:[],viewer_access:[],project_signin_links:[],sqlite_master:[],sqlite_schema:[]};
  const run=sql=>rows[sql.match(/FROM (\w+)/)[1]];
  function insert(slug){
    rows.projects.push({slug,client,revision:"v1",active:1});
    rows.members.push({project:slug,email,role:"owner",enabled:1});
    rows.plan_ids.push({plan_id:rows.projects.length,project:slug});
  }
  insert("reviewed");
  assert.deepEqual(await onboardingSchema(run,site.receipt,client),{});
  const before=await reviewedSnapshot(run,site,email);
  site.receipt.releaseD1={version:2};
  await assert.rejects(reviewedSnapshot(run,site,email),/Installed D1 history/);
  delete site.receipt.releaseD1;
  insert("private");
  await assert.rejects(reviewedSnapshot(run,site,email));
  site.receipt.privateProjects=["private"];
  const after=await reviewedSnapshot(run,site,email);
  assert.equal(before.reviewed,after.reviewed);
  assert.notEqual(before.hash,after.hash);
  rows.members[1].role="viewer";
  await assert.rejects(reviewedSnapshot(run,site,email));
  rows.members[1].role="owner";
  rows.viewer_access.push({project:"private",email});
  await assert.rejects(reviewedSnapshot(run,site,email));
});

test("the release review detects changes in activity enrollment and revoked devices",async t=>{
  const {base,run}=fleet(t);
  await run();
  const {db,target}=base;
  const query=async(sql,args=[])=>db.prepare(sql).all(...args);
  const snapshot=async()=>(await accessSnapshot(query,target,"owner@learnrudi.com")).access;
  const empty=await snapshot();
  db.prepare("INSERT INTO agent_pilots VALUES(?,?,1)").run("owner@learnrudi.com",target.slug);
  assert.notEqual(await snapshot(),empty);
  db.prepare("INSERT INTO agent_devices VALUES(?,?,?,?,?,1)").run("sample","owner@learnrudi.com",target.slug,"example","sender");
  const enrolled=await snapshot();
  db.exec("UPDATE agent_devices SET enabled=0");
  assert.notEqual(await snapshot(),enrolled);
  db.exec("DROP TRIGGER agent_assigned; CREATE TRIGGER agent_assigned AFTER UPDATE ON agent_events BEGIN SELECT 1; END");
  await assert.rejects(snapshot(),/Unexpected activity schema/);
  db.exec("DROP TABLE agent_events");
  await assert.rejects(snapshot(),/Unexpected activity schema/);
});
