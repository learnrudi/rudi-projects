import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {owner,viewer} from "../mcp-fixture.mjs";
import {alternate,identityFixture} from "../identity-fixture.mjs";
import {holdKey} from "../recovery-gate.mjs";
import {profileKey} from "../portal-profile.mjs";
import {synthetic} from "../remote-mcp/synthetic.mjs";

const create={type:"project",name:"Local sample",month:"2027-01",requestId:"create-request",organization:"rudi"};
async function start({visit}){
  const check=await visit(owner);
  const old=(await check.text()).match(/name="attempt" value="([^"]*)"/)[1];
  assert.equal((await visit(owner,"step=start&attempt="+old)).status,303);
  const next=await visit(alternate);
  return (await next.text()).match(/name="attempt" value="([^"]+)"/)[1];
}
async function link(setup){
  const attempt=await start(setup);
  assert.equal((await setup.visit(alternate,"step=confirm&attempt="+attempt)).status,303);
  return attempt;
}

test("owner link requires two exact sign-ins, current request, same origin and different subjects",async t=>{
  const setup=await identityFixture(t);
  const {db,visit,token,send}=setup;
  const blocked=async()=>assert.equal((await send(await token(alternate))).status,403);
  await blocked();
  assert.equal((await visit(viewer)).status,403);
  assert.equal((await visit(owner,undefined,undefined,{aud:["elsewhere"]})).status,401);
  assert.equal((await visit(alternate,"step=start&attempt=")).status,403);
  assert.equal((await visit(owner,"step=start&attempt=",{Origin:"https://elsewhere.example"})).status,403);
  assert.equal((await visit(owner,"step=start&attempt=&address=another")).status,409);
  const attempt=await start(setup);
  const body="step=confirm&attempt="+attempt;
  await blocked();
  assert.equal((await visit(owner,body)).status,409);
  assert.equal((await visit(alternate,body,undefined,{sub:"user"})).status,403);
  assert.equal((await visit(alternate,body+"extra")).status,409);
  await db.prepare("UPDATE mcp_identity_links SET expires=0").run();
  assert.equal((await visit(alternate,body)).status,403);
  const second=await link(setup);
  assert.notEqual(second,attempt);
  assert.equal((await visit(alternate,body)).status,409);
  assert.equal((await send(await token(alternate,{sub:"another"}))).status,403);
  assert.equal((await visit(owner,"step=revoke&attempt="+second)).status,303);
  await blocked();
  assert.equal((await visit(alternate,body)).status,403);
  assert.equal((await send(await token())).status,200);
});

test("one owner shares grants and retry receipts while preserving signed audit subjects",async t=>{
  const setup=await identityFixture(t);
  const {client,db}=setup;
  await link(setup);
  const first=await client(owner,"one"),second=await client(alternate,"two");
  assert.deepEqual((await first.read("workspace_context")).identity,{linked:true,signIn:"primary"});
  assert.deepEqual((await second.read("workspace_context")).identity,{linked:true,signIn:"alternate"});
  const created=await second.read("initiatives_create",create);
  assert.equal((await first.read("initiatives_create",create)).duplicate,true);
  assert.equal(await db.prepare("SELECT email FROM members").first("email"),owner);
  assert.equal(await db.prepare("SELECT edited_by FROM projects").first("edited_by"),"alternate-user");
  const edit={organization:"rudi",id:created.id,revision:created.revision,requestId:"edit-sample",name:"Renamed"};
  const saved=await first.read("initiatives_update",edit);
  assert.equal((await second.read("initiatives_update",edit)).appliedRevision,saved.revision);
  assert.equal((await second.read("initiatives_read",{organization:"rudi",id:created.id})).name,"Renamed");
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.ok((await second.call("initiatives_update",edit)).isError);
  await db.prepare("UPDATE mcp_identity_links SET state='revoked'").run();
  await assert.rejects(second.call("workspace_context"));
  assert.equal((await first.read("workspace_context")).identity.linked,false);
  assert.ok((await first.read("workspace_switch",{organization:"rudi"})).writes.includes("tasks_save"));
});

async function pair(t){
  const setup=await identityFixture(t);
  const {peer,client,route}=setup;
  await link(setup);
  const a=await client(owner,"first-client"),b=await client(alternate,"second-client");
  const {id}=await a.read("initiatives_create",create);
  const sample=JSON.parse((await synthetic.list(0,1)).rows[0].document);
  sample.name="Portal sample";
  sample.connections={private:"do-not-return"};
  sample.tasks[0].notes="do-not-return";
  for(const [slug,tenant,role] of [[route.slug,route.client,"owner"],["private",route.client,"owner"],
    ["viewer",route.client,"viewer"],["outside","another","owner"]]){
    await peer.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'rev',?,1)")
      .bind(slug,tenant,JSON.stringify(sample)).run();
    await peer.prepare("INSERT INTO members VALUES(?,?,?,1)").bind(slug,owner,role).run();
  }
  // Import a matching UUID before the immutable identity triggers are installed.
  const manager=readFileSync(new URL("../manager.sql",import.meta.url),"utf8").trim().split(/;\n\n/);
  await peer.prepare(manager.shift()).run();
  await peer.prepare("INSERT INTO plan_ids(project,plan_uuid) VALUES('private',?)").bind(id).run();
  for(const statement of manager)await peer.prepare(statement).run();
  return {...setup,a,b,id,organization:route.id};
}

test("concurrent clients switch independently even with identical UUIDs and no ambient default",async t=>{
  const {a,b,id,organization,peer}=await pair(t);
  const list=await a.read("workspace_organizations");
  assert.deepEqual(list.organizations.map(x=>x.id),["rudi",organization]);
  assert.doesNotMatch(JSON.stringify(list),/@|https|learnrudi|demo-plan/);
  assert.equal((await b.read("workspace_context")).organization,null);
  assert.ok((await b.call("initiatives_list")).isError);
  assert.ok((await a.call("initiatives_create",{...create,organization:undefined})).isError);
  assert.ok((await a.call("workspace_switch",{organization:"Example Studio"})).isError);
  assert.ok((await b.call("workspace_switch",{organization:crypto.randomUUID()})).isError);
  assert.ok((await b.call("workspace_switch",{organization,host:"other"})).isError);
  const [local,portal]=await Promise.all([a.read("workspace_switch",{organization:"rudi"}),b.read("workspace_switch",{organization})]);
  assert.equal(local.readOnly,false);
  assert.equal(portal.readOnly,true);
  assert.deepEqual(portal.writes,[]);
  const [first,second]=await Promise.all([a.read("initiatives_read",{organization:"rudi",id}),b.read("initiatives_read",{organization,id})]);
  assert.equal(first.name,"Local sample");
  assert.equal(second.name,"Portal sample");
  assert.equal((await a.read("initiatives_list",{organization})).items.length,2);
  assert.equal((await b.read("initiatives_list",{organization:"rudi"})).items.length,1);
  assert.ok((await b.call("initiatives_list",{organization,status:"Active"})).isError);
  const plans=await b.read("initiatives_list",{organization:"rudi",status:"Active"});
  assert.deepEqual(plans.items.map(p=>p.name),["Local sample"]);
  assert.equal(plans.items[0].revision,first.revision);
  for(const name of ["tasks_list","teams_list","initiatives_report","workspace_my_work","documents_list"]){
    const data=await a.read(name,{organization,id});
    assert.doesNotMatch(JSON.stringify(data),/do-not-return/);
    assert.equal(data.organization,organization);
  }
  const portalTask=(await a.read("tasks_list",{organization,id})).items[0];
  const exact=await a.read("tasks_list",{organization,id,taskId:portalTask.id});
  assert.equal(exact.items.length,1);
  assert.ok(!("notes" in exact.items[0])&&!("comments" in exact.items[0]));
  assert.ok((await b.read("teams_inbox",{organization,id,name:"Sam"})).total);
  assert.ok((await b.call("initiatives_create",{...create,organization})).isError);
  assert.ok((await b.call("tasks_save",{organization,id,revision:"rev",requestId:"block-portal",
    task:{name:"No",start:"2027-01-01"}})).isError);
  assert.equal(await peer.prepare("SELECT count(*) AS n FROM edits").first("n"),0);
});

test("portal route requires both grants, exact directory, verified profile, and recovery clearance",async t=>{
  const {a,id,organization,db,peer,bucket,route}=await pair(t);
  const denied=async()=>assert.ok((await a.call("initiatives_read",{organization,id})).isError);
  const allowed=async()=>assert.equal((await a.read("initiatives_read",{organization,id})).name,"Portal sample");
  await allowed();
  for(const slug of ["private",route.slug]){
    await peer.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(slug).run();
    await denied();
    await peer.prepare("UPDATE members SET enabled=1 WHERE project=?").bind(slug).run();
  }
  await db.prepare("UPDATE workspace_memberships SET enabled=0").run();
  await denied();
  assert.equal((await a.read("workspace_organizations")).organizations.length,1);
  assert.ok((await a.call("initiatives_list")).isError);
  await db.prepare("UPDATE workspace_memberships SET enabled=1,host='wrong.learnrudi.com'").run();
  await denied();
  await db.prepare("UPDATE workspace_memberships SET host=?").bind(route.host).run();
  await allowed();
  await bucket.put(holdKey,"hold");
  await denied();
  assert.equal((await a.read("initiatives_read",{organization:"rudi",id})).name,"Local sample");
  await bucket.delete(holdKey);
  await bucket.put(profileKey(route.digest),"changed");
  await denied();
});
