import test from "node:test";
import assert from "node:assert/strict";
import {identityFixture} from "../identity-fixture.mjs";
import {owner} from "../mcp-fixture.mjs";
import {ownerStore} from "../remote-mcp/owner-store.mjs";
import {versionRequest} from "../initiative-versions.mjs";
import {upgradeD1Schema} from "../schema-upgrades.mjs";

const request=()=>({requestId:crypto.randomUUID()});

test("suspension prevents creation and its receipts without blocking first enrollment",async t=>{
  const {db,client}=await identityFixture(t,true);
  const {read,call}=await client();
  const create={organization:"rudi",...request(),name:"New garden",type:"project",month:"2027-04",supervisor:"Ari"};
  const counts=()=>db.prepare(`SELECT (SELECT count(*) FROM projects) projects,
    (SELECT count(*) FROM members) members,(SELECT count(*) FROM plan_activity) receipts,
    (SELECT count(*) FROM workspace_activity) audits`).first();
  const before=await counts();
  const suspend=()=>db.prepare(`INSERT INTO organization_accounts(organization,email,enabled)
    VALUES('rudi',?,0) ON CONFLICT(organization,email) DO UPDATE SET enabled=0`).bind(owner).run();
  await suspend();
  assert.ok((await call("initiatives_create",create)).isError);
  assert.deepEqual(await counts(),before);
  assert.ok((await call("initiatives_create",{...create,preview:true})).isError);
  await db.prepare("DELETE FROM organization_accounts WHERE email=? AND organization='rudi'").bind(owner).run();
  const {organization,...args}=create;
  let attempted=false;
  const DB={withSession:()=>({prepare:sql=>db.prepare(sql),async batch(statements){
    attempted=true;
    await suspend();
    return db.batch(statements);
  }})};
  const result=await ownerStore({DB},{email:owner,sub:"owner"}).write("initiatives_create",args);
  assert.ok(attempted&&result.error);
  assert.deepEqual(await counts(),before);
  await db.prepare("DELETE FROM organization_accounts WHERE email=? AND organization='rudi'").bind(owner).run();
  const saved=await read("initiatives_create",create);
  assert.ok(saved.id);
  assert.equal((await read("initiatives_create",create)).duplicate,true);
});

test("unversioned Owner receipts also require current account access",async t=>{
  const {db,client}=await identityFixture(t,true);
  const {read,call}=await client();
  const {id,revision}=await read("initiatives_create",{organization:"rudi",...request(),name:"Garden",
    type:"project",month:"2027-04",supervisor:"Ari"});
  const change={organization:"rudi",id,revision,...request(),task:{name:"Plant",start:"2027-04-01"}};
  const saved=await read("tasks_save",change);
  const enable=value=>db.prepare("UPDATE organization_accounts SET enabled=? WHERE organization='rudi' AND email=?")
    .bind(value,owner).run();
  await enable(0);
  const denied=await call("tasks_save",change);
  assert.ok(denied.isError);
  assert.ok(!JSON.stringify(denied).includes(saved.taskId));
  await enable(1);
  assert.equal((await read("tasks_save",change)).appliedRevision,saved.revision);
});

for(const type of ["project","campaign","operation"]){
  test(type+" Owner MCP stays on Current and detects both stale revisions and new checkpoints",checkCurrent);

  async function checkCurrent(t){
    const {db,client,route}=await identityFixture(t,true);
    const {read,call}=await client();
    const {id}=await read("initiatives_create",{organization:"rudi",...request(),name:"Workshop",
      type,month:"2027-04",supervisor:"Ari"});
    const target={organization:"rudi",id};
    const {project:slug}=await db.prepare("SELECT project FROM plan_ids WHERE plan_uuid=?").bind(id).first();
    const env={CLIENT:"rudi",DB:db,WORKSPACE_OWNER:owner};
    const actor={email:owner,sub:"example"};
    const web=async input=>{
      const result=await versionRequest(env,actor,slug,input);
      assert.equal(result.status,200);
      return result.data;
    };
    const brief=()=>read("initiatives_read",target);
    const {revision,versionContext}=await brief();
    assert.equal(versionContext,undefined);
    await upgradeD1Schema(db,"rudi");
    const live=await brief();
    assert.deepEqual(live.versionContext,{target:"current",revision,latestVersion:0,label:null,changedSinceVersion:null});
    const task={name:"Print guides",start:"2027-04-01"};
    const first={...target,...request(),revision,task,expectedVersion:0};
    assert.equal((await read("tasks_save",{...first,preview:true})).preview,true);
    const save={action:"save",revision,head:0,label:"One event",reason:"Initial scope"};
    await web(save);
    assert.ok((await call("tasks_save",first)).isError);
    const pin={target:"current",revision,latestVersion:1,label:"One event",changedSinceVersion:false};
    for(const name of ["initiatives_read","tasks_list","initiatives_report","teams_inbox"]){
      const data=await read(name,name==="teams_inbox"?{...target,name:"Ari"}:target);
      assert.deepEqual(data.versionContext,pin);
      assert.ok(!JSON.stringify(data).includes("Initial scope"));
    }
    assert.ok((await call("tasks_save",{...first,revision:"history-1",expectedVersion:1})).isError);
    assert.ok((await call("tasks_save",{...first,organization:route.id,expectedVersion:1})).isError);
    assert.ok((await call("tasks_save",{...first,expectedVersion:1,version:1})).isError);
    const later={...target,...request(),revision,objective:"Two workshops",expectedVersion:1};
    const updated=await read("initiatives_update",later);
    assert.ok((await call("tasks_save",{...first,expectedVersion:1})).isError);
    assert.deepEqual((await brief()).versionContext,{...pin,revision:updated.revision,latestVersion:2,label:"Updated objective"});
    const from={head:2,revision:updated.revision,from:1};
    const {snapshot}=await web({...from,action:"view"});
    assert.equal(snapshot.brief.objective,"");
    assert.equal((await brief()).objective,"Two workshops");
    const {review}=await web({...from,action:"preview"});
    const restored=await web({...from,action:"restore",review,reason:"One event is enough"});
    assert.ok((await call("tasks_save",{...first,revision:updated.revision,expectedVersion:1})).isError);
    assert.deepEqual((await brief()).versionContext,{...pin,revision:restored.revision,latestVersion:3,label:"Restored from V1"});
    const fresh={...first,...request(),revision:restored.revision,expectedVersion:3};
    const applied=await read("tasks_save",fresh);
    assert.ok(applied.taskId);
    assert.ok((await read("tasks_save",fresh)).duplicate);
    const setAccount=enabled=>db.prepare("UPDATE organization_accounts SET enabled=? WHERE organization='rudi' AND email=?")
      .bind(enabled,owner).run();
    await setAccount(0);
    const denied=await call("tasks_save",fresh);
    assert.ok(denied.isError);
    assert.ok(!JSON.stringify(denied).includes(applied.taskId));
    await setAccount(1);
    assert.equal((await read("tasks_save",fresh)).appliedRevision,applied.revision);
    assert.ok((await call("tasks_save",{...fresh,expectedVersion:1})).isError);
    assert.equal((await read("tasks_list",target)).items.length,1);
    const firstTask=await brief();
    assert.equal(firstTask.versionContext.latestVersion,4); // A new Planning section.
    await read("tasks_save",{...target,...request(),revision:firstTask.revision,expectedVersion:4,
      task:{id:applied.taskId,appendNote:"Order print stock"}});
    const changed=await brief();
    assert.equal(changed.versionContext.latestVersion,4);
    assert.equal(changed.versionContext.changedSinceVersion,true);
    const metadata={revision:changed.revision,head:4,from:4};
    await web({...metadata,action:"rename",label:"First workshop"});
    assert.equal((await brief()).versionContext.label,"First workshop");
    await web({...metadata,action:"trash"});
    assert.deepEqual((await brief()).versionContext,{...live.versionContext,revision:changed.revision});
    const edit={...target,...request(),revision:changed.revision,name:"Add a workshop",expectedVersion:4};
    assert.ok((await call("initiatives_update",edit)).isError);
    const saved=await read("initiatives_update",{...edit,expectedVersion:0});
    await web({...metadata,revision:saved.revision,action:"recover",from:0});
    assert.equal((await brief()).versionContext.label,"First workshop");
    await db.prepare("UPDATE members SET role='viewer' WHERE project=?").bind(slug).run();
    assert.equal((await brief()).versionContext,undefined);
  }
}

test("unversioned Owner edits cannot outlive access between preview and the write batch",async t=>{
  const {db,client}=await identityFixture(t,true);
  const {read}=await client();
  await upgradeD1Schema(db,"rudi");
  const {id,revision}=await read("initiatives_create",{organization:"rudi",...request(),name:"Garden",
    type:"project",month:"2027-04",supervisor:"Ari"});
  const args={id,revision,...request(),objective:"Plant more trees"};
  const snapshot=()=>db.prepare(`SELECT revision,document,
    (SELECT count(*) FROM plan_activity WHERE project=p.slug) receipts,
    (SELECT count(*) FROM initiative_version_records WHERE project=p.slug) versions
    FROM projects p JOIN plan_ids i ON i.project=p.slug WHERE i.plan_uuid=?`).bind(id).first();
  const initial=await snapshot();
  let writing=false,suspended=false;
  const DB={withSession:()=>({
    prepare(sql){
      if(sql.startsWith("UPDATE projects SET"))writing=true;
      return db.prepare(sql);
    },
    async batch(statements){
      if(writing&&!suspended){
        suspended=true;
        await db.prepare("UPDATE organization_accounts SET enabled=0 WHERE organization='rudi' AND email=?").bind(owner).run();
      }
      return db.batch(statements);
    }
  })};
  const store=ownerStore({DB},{email:owner,sub:"test"});
  assert.ok((await store.write("initiatives_update",{...args,preview:true})).checkpoint);
  const result=await store.write("initiatives_update",args);
  assert.equal(suspended,true);
  assert.deepEqual(await snapshot(),initial);
  assert.ok(result.error);
  await db.prepare("UPDATE organization_accounts SET enabled=1 WHERE organization='rudi' AND email=?").bind(owner).run();
  assert.ok((await store.write("initiatives_update",args)).revision);
  assert.equal((await snapshot()).versions,2);
});

test("one owner-approved change set creates one version and a retry cannot duplicate it",async t=>{
  const {db,client,route}=await identityFixture(t,true);
  const {read,call}=await client();
  await upgradeD1Schema(db,"rudi");
  const {id,revision}=await read("initiatives_create",{organization:"rudi",...request(),name:"Garden",
    type:"campaign",month:"2027-04",supervisor:"Ari"});
  const target={organization:"rudi",id};
  const brief=()=>read("initiatives_read",target);
  const change={...target,revision,...request(),expectedVersion:0,strategy:"Invite schools",
    sectionEdits:["Plan","Launch","Measure","Review","Improve","Repeat"].map(name=>({name}))};
  assert.ok((await call("initiatives_update",{...change,organization:route.id})).isError);
  const preview=await read("initiatives_update",{...change,preview:true});
  assert.match(preview.checkpoint.reason,/6 sections/);
  assert.equal((await brief()).versionContext.latestVersion,0);
  const result=await read("initiatives_update",change);
  assert.equal((await read("initiatives_update",change)).duplicate,true);
  const saved=await brief();
  assert.equal(saved.versionContext.latestVersion,2);
  assert.equal(saved.strategy,"Invite schools");
  assert.ok(saved.sections.includes("Repeat"));
  const edit={...target,revision:result.revision,...request(),expectedVersion:2};
  assert.ok((await call("initiatives_update",{...edit,sectionEdits:[{name:"First"},{name:"Plan"}]})).isError);
  assert.equal((await brief()).revision,result.revision);
  const renamed=await read("initiatives_section",{...edit,previous:"Plan",name:"Prepare"});
  assert.equal((await brief()).versionContext.latestVersion,3);
  await read("initiatives_section",{...edit,...request(),revision:renamed.revision,expectedVersion:3,name:"Close"});
  assert.equal((await brief()).versionContext.latestVersion,4);
});

test("suggestions require owner review, tolerate retries and expire when the plan changes",async t=>{
  const {db,client,route}=await identityFixture(t,true);
  const {read,call}=await client();
  const {id,revision}=await read("initiatives_create",{organization:"rudi",...request(),name:"Garden",
    type:"operation",month:"2027-04",supervisor:"Ari"});
  const {project:slug}=await db.prepare("SELECT project FROM plan_ids WHERE plan_uuid=?").bind(id).first();
  const env={CLIENT:"rudi",DB:db,WORKSPACE_OWNER:owner},actor={email:owner,sub:"example"};
  const post=input=>versionRequest(env,actor,slug,input);
  const target={organization:"rudi",id};
  const brief=()=>read("initiatives_read",target);
  const proposal={...target,revision,...request(),expectedVersion:0,label:"First harvest",reason:"First week complete"};
  const tool="initiatives_propose_version";
  assert.ok((await call(tool,proposal)).isError);
  await upgradeD1Schema(db,"rudi");
  const menu=async()=>(await post({action:"list",revision:(await brief()).revision})).data.menu;
  assert.ok((await call(tool,{...proposal,organization:route.id})).isError);
  assert.ok((await call(tool,{...proposal,approve:true})).isError);
  assert.equal((await read(tool,{...proposal,preview:true})).preview,true);
  assert.equal((await menu()).suggestion,undefined);
  const first=await read(tool,proposal);
  assert.equal(first.proposed,true);
  assert.equal((await read(tool,proposal)).duplicate,true);
  const setAccess=enabled=>db.prepare("UPDATE organization_accounts SET enabled=? WHERE organization='rudi' AND email=?")
    .bind(enabled,owner).run();
  await setAccess(0);
  const denied=await call(tool,proposal);
  assert.ok(denied.isError);
  assert.ok(!JSON.stringify(denied).includes(first.proposalId));
  await setAccess(1);
  assert.equal((await read(tool,proposal)).proposalId,first.proposalId);
  assert.ok((await call(tool,{...proposal,...request()})).isError);
  const pending=await menu();
  assert.equal(pending.suggestion.id,first.proposalId);
  assert.equal(pending.head,0);
  assert.equal((await brief()).revision,revision);
  const decision={head:0,revision:pending.stamp,proposalId:first.proposalId};
  const approve={...decision,action:"approve",label:"Harvest",reason:"Confirmed first harvest"};
  assert.equal((await versionRequest(env,{...actor,email:"guest@example.org"},slug,approve)).status,403);
  assert.equal((await post({...decision,action:"decline"})).status,200);
  assert.equal((await post(approve)).status,409);
  assert.equal((await menu()).head,0);
  const second=await read(tool,{...proposal,...request()});
  const accept={...approve,proposalId:second.proposalId,revision:(await menu()).stamp};
  assert.equal((await post(accept)).status,200);
  assert.equal((await post(accept)).status,409);
  const named=await menu();
  assert.equal(named.head,1);
  assert.equal(named.rows[0].label,"Harvest");
  assert.equal(named.suggestion,undefined);
  const third=await read(tool,{...proposal,...request(),expectedVersion:1});
  const review={...approve,proposalId:third.proposalId,revision:(await menu()).stamp,head:1,label:"First week"};
  assert.equal((await post(review)).status,200);
  assert.equal((await menu()).head,1);
  assert.equal((await brief()).versionContext.label,"First week");
  const stale=await read(tool,{...proposal,...request(),expectedVersion:1});
  const ticket=(await menu()).stamp;
  await read("initiatives_update",{...target,...request(),revision,name:"Garden weekly"});
  assert.equal((await post({...review,proposalId:stale.proposalId,revision:ticket})).status,409);
  assert.equal((await menu()).suggestion,undefined);
  assert.equal((await menu()).head,1);
});
