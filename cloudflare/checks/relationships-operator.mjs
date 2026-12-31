import assert from "node:assert/strict";
import test from "node:test";
import {fixture,owner} from "../workspace-fixture.mjs";
import {holdKey,readyKey} from "../recovery-gate.mjs";
import {clientIdentitySQL} from "../remote-mcp/outreach-schema.mjs";
import {relationshipUpgrade} from "../relationships-operator.mjs";

async function setup(t,options){
  const {db,bucket,dispose}=await fixture(undefined,options);
  t.after(dispose);
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES('same','rudi-online','v1','{}',1)").run();
  await db.prepare("INSERT INTO members VALUES('same',?,'owner',1)").bind(owner).run();
  const approved={organization:"rudi",client:"rudi",account:"test",uuid:crypto.randomUUID(),worker:"test-worker",
    database:"test-db",bucket:"test-bucket",created:"first"};
  const live={account:"test",worker:approved.worker,database:{uuid:approved.uuid,name:approved.database},
    store:{name:approved.bucket,creation_date:"first",managed:false,domains:[]},
    bindings:[{name:"CLIENT",type:"plain_text",text:"rudi"},{name:"DB",type:"d1",id:approved.uuid},
      {name:"FILES",type:"r2_bucket",bucket_name:approved.bucket}],DB:db,FILES:bucket,drain:async()=>true};
  const run=(reviewed,patch={})=>relationshipUpgrade(approved,async worker=>{
    assert.equal(worker,approved.worker);
    return {...live,...patch};
  },reviewed);
  const count=()=>db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name GLOB 'relationship_*'").first("n");
  return {approved,live,run,count,db,bucket};
}

test("operator preview is read only, tied to one storage pair and requires drained writers",async t=>{
  const {run,count,live,approved}=await setup(t);
  const preview=await run();
  assert.equal(preview.reason,"missing");
  assert.equal(await count(),0);
  for(const patch of [{account:"other"},{worker:"other"},{database:{...live.database,uuid:crypto.randomUUID()}},
    {store:{...live.store,creation_date:"replaced"}},{store:{...live.store,managed:true}},
    {store:{...live.store,domains:["public"]}},{bindings:live.bindings.slice(1)},
    {bindings:[...live.bindings,live.bindings[1]]},{drain:async()=>false}]){
    await assert.rejects(run(preview.digest,patch));
  }
  await assert.rejects(run("changed"),/Review/);
  assert.equal(await count(),0);
  const installed=await run(preview.digest);
  assert.equal(installed.ready,true);
  assert.equal(installed.enabled,false);
  assert.equal(installed.opportunities,false);
  assert.equal(installed.version,2);
  assert.equal(installed.applied.length,2);
  assert.equal(approved.organization,"rudi");
  await assert.rejects(run(preview.digest),/Review/);
  const after=await run();
  assert.deepEqual(await run(after.digest),installed);
});

test("operator stops before installation on foreign client data, lost registration or a recovery hold",async t=>{
  // Exercise identity drift on a customer store without a base-only pilot schema.
  const {run,count,bucket,db,live,approved}=await setup(t,{customer:"synthetic"});
  const {digest}=await run();
  await db.prepare("UPDATE projects SET client='synthetic'").run();
  await assert.rejects(run(digest),/partition/);
  approved.client=live.bindings[0].text="synthetic";
  approved.organization=crypto.randomUUID();
  await assert.rejects(run(),/Unregistered/);
  await db.prepare("CREATE TABLE client_workspace_identity (singleton INTEGER PRIMARY KEY, client TEXT, organization TEXT)").run();
  await assert.rejects(run(),/Unverified Workspace schema/);
  await db.prepare("DROP TABLE client_workspace_identity").run();
  await db.prepare(clientIdentitySQL).run();
  await db.prepare("INSERT INTO client_workspace_identity VALUES(1,'synthetic',?)").bind(crypto.randomUUID()).run();
  await assert.rejects(run(),/mismatch/);
  await db.prepare("UPDATE client_workspace_identity SET organization=?").bind(approved.organization).run();
  const fresh=await run();
  await bucket.put(holdKey,crypto.randomUUID());
  await assert.rejects(run(fresh.digest),/Recovery incomplete/);
  assert.equal(await count(),0);
});

for(const finished of [false,true])test("a recovery during drain cancels installation even if released: "+finished,async t=>{
  const {run,count,bucket}=await setup(t);
  const {digest}=await run();
  const id=crypto.randomUUID();
  await assert.rejects(run(digest,{drain:async()=>{
    await bucket.put(holdKey,id);
    if(finished)await bucket.put(readyKey,id);
    return true;
  }}),/Recovery/);
  assert.equal(await count(),0);
});

test("the second batch cannot run if recovery starts after the first checkpoint",async t=>{
  const {run,bucket,db,approved,live}=await setup(t);
  const {digest}=await run();
  const resolve=async()=>{
    const table=await db.prepare("SELECT name FROM sqlite_schema WHERE name='relationship_migrations'").first();
    if(table)await bucket.put(holdKey,crypto.randomUUID());
    return live;
  };
  await assert.rejects(relationshipUpgrade(approved,resolve,digest),/Recovery/);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM relationship_migrations").first("n"),1);
  assert.equal(await db.prepare("SELECT enabled FROM relationship_settings").first("enabled"),0);
  assert.equal(await db.prepare("SELECT name FROM sqlite_schema WHERE name='relationship_records'").first(),null);
});
