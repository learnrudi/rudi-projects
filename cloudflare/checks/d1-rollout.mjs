import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {createPlan} from "../../src/plan.mjs";
import {initialize} from "../provision.mjs";
import {checksum,decompose} from "../storage.mjs";
import {fixture} from "../workspace-fixture.mjs";
import {owner,portalFixture} from "../portal-fixture.mjs";
import {reviewedSnapshot} from "../reviewed-release.mjs";
import {signature} from "../client-access.mjs";
import {portalTabs} from "../portal-profile.mjs";
import {holdKey,readyKey} from "../recovery-gate.mjs";
import {campaignSchema} from "../remote-mcp/outreach-schema.mjs";
import {inspectD1Fleet,applyD1Upgrade} from "../d1-rollout.mjs";
import {relationshipUpgrade} from "../relationships-operator.mjs";
import {upgradeD1Schema} from "../schema-upgrades.mjs";
import {onboardingSchema,relationshipInventory} from "../relationships-inventory.mjs";
import {capturePoint,recover} from "../recovery.mjs";

function registration(client,DB,FILES){
  const reg={account:"synthetic",client,worker:client+"-worker",uuid:crypto.randomUUID(),
    database:client+"-db",bucket:client+"-files",created:"first",organization:client==="rudi"?"rudi":crypto.randomUUID()};
  const live={account:reg.account,worker:reg.worker,database:{uuid:reg.uuid,name:reg.database},
    store:{name:reg.bucket,creation_date:reg.created,managed:false,domains:[]},
    bindings:[{name:"CLIENT",type:"plain_text",text:client},{name:"DB",type:"d1",id:reg.uuid},
      {name:"FILES",type:"r2_bucket",bucket_name:reg.bucket}],DB,FILES,drain:async()=>true};
  const query=async(sql,params=[])=>(await DB.prepare(sql).bind(...params).all()).results;
  const read=async key=>{
    const file=await FILES.get(key);
    return file?new Uint8Array(await file.arrayBuffer()):null;
  };
  const io={scope:reg.uuid,query,read,put:(key,bytes)=>FILES.put(key,bytes),
    bookmark:async()=>"known-good",drain:async()=>true,retain:async()=>{}};
  const resolve=async worker=>{
    assert.equal(worker,reg.worker);
    return live;
  };
  return {reg,live,query,io,resolve,inspect:async()=>(await inspectD1Fleet([reg],resolve))[0],
    apply:proof=>applyD1Upgrade(reg,resolve,proof)};
}

async function stores(t){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {}",
    compatibilityDate:"2026-08-01",d1Databases:["A","B"],r2Buckets:["RA","RB"]}));
  t.after(()=>mf.dispose());
  return Promise.all(["A","B"].map(async name=>registration("sample-"+name.toLowerCase(),
    await mf.getD1Database(name),await mf.getR2Bucket("R"+name))));
}

async function seed(store){
  const {query,reg,live}=store;
  const plan=createPlan("Example","2027-01");
  plan.library={folders:[],items:[{id:"brief",title:"File",filename:"brief.txt",data:btoa("private fixture")}]};
  const {document,files}=await decompose(plan,"same");
  for(const [key,data] of files)await live.FILES.put(key,data);
  await query("INSERT INTO projects(slug,client,revision,document,active) VALUES('same',?,'r1',?,1)",[reg.client,document]);
  await query("INSERT INTO members VALUES('same','disabled@example.org','viewer',0)");
  await query("INSERT INTO edits VALUES('same','r1','test','2026-12-30')");
  return [...files.keys()][0];
}

async function legacy(store){
  await initialize(store.query);
  const file=await seed(store);
  const identity=await campaignSchema(store.query,{client:store.reg.client,slug:"same"},true);
  store.reg.organization=identity.organization;
  return file;
}

test("a new customer starts empty, binds once and shares onboarding and recovery evidence",async t=>{
  const [a]=await stores(t);
  assert.equal((await a.inspect()).reason,"held");
  a.reg.newDatabase=true;
  await assert.rejects(relationshipUpgrade(a.reg,a.resolve),/registered, seeded/);
  const plan=await a.inspect();
  assert.equal(plan.reason,"new");
  assert.deepEqual(plan.pending.map(x=>x.id),[1,2,3]);
  assert.deepEqual(await a.query("SELECT name FROM sqlite_schema WHERE name='projects'"),[]);
  const current=await a.apply(plan.proof);
  assert.equal(current.version,3);
  assert.equal(current.enabled,false);
  assert.equal(current.opportunities,false);
  assert.deepEqual(current.pending,[]);
  assert.deepEqual(await a.apply(current.proof),current);
  await assert.rejects(a.apply(plan.proof),/Review/);
  await assert.rejects(onboardingSchema(a.query,{},a.reg.client),/partition/);
  const pinned={onboardingD1:current.ledger};
  assert.deepEqual((await onboardingSchema(a.query,pinned,a.reg.client)).ledger,current.ledger);
  await assert.rejects(onboardingSchema(a.query,{...pinned,live:true},a.reg.client),/partition/);
  const file=await seed(a);
  delete a.reg.newDatabase;
  const {ledger,boundary}=await onboardingSchema(a.query,{},a.reg.client);
  assert.deepEqual(ledger,current.ledger);
  assert.equal((await relationshipInventory(a.query)).boundary,boundary);
  a.reg.onboardingD1=ledger;
  a.reg.baseline=current.baseline;
  assert.equal((await a.inspect()).reason,"current");
  const point=await capturePoint(a.io);
  const original=await a.io.read(file);
  await a.live.FILES.delete(file);
  // The database is already at the bookmark. Exercise a file-only repair.
  a.io.restore=async bookmark=>assert.equal(bookmark,"known-good");
  assert.equal((await recover(a.io,point)).repaired,1);
  assert.deepEqual(await a.io.read(file),original);
  assert.deepEqual((await a.inspect()).ledger,ledger);
  a.reg.releaseD1={...ledger,owner:"other"};
  assert.equal((await a.inspect()).reason,"held");
  await assert.rejects(onboardingSchema(a.query,a.reg,a.reg.client),/differs/);
});

test("fleet preview and interrupted single-store retry preserve files, grants, audit and the peer",async t=>{
  const [a,b]=await stores(t);
  const file=await legacy(a);
  await legacy(b);
  await upgradeD1Schema(b.live.DB,b.reg.organization,b.reg.client,undefined,1);
  const snapshot=async()=>Promise.all(["projects","members","edits","plan_ids"].map(table=>
    a.query("SELECT * FROM "+table)));
  const original=await snapshot(),bytes=await a.io.read(file);
  const resolve=async worker=>worker===a.reg.worker?a.live:b.live;
  const [first,peer]=await inspectD1Fleet([a.reg,b.reg],resolve);
  assert.deepEqual([first.version,peer.version],[0,1]);
  const before=await capturePoint(a.io);
  await assert.rejects(a.apply(peer.proof),/Review/);
  const interrupt=async worker=>{
    if((await a.query("SELECT name FROM sqlite_schema WHERE name='relationship_migrations'")).length)
      throw Error("Interrupted at checkpoint");
    return a.resolve(worker);
  };
  await assert.rejects(applyD1Upgrade(a.reg,interrupt,first.proof),/Interrupted/);
  const retry=await a.inspect();
  assert.equal(retry.version,1);
  assert.deepEqual(retry.pending.map(x=>x.id),[2,3]);
  await assert.rejects(a.apply(first.proof),/Review/);
  const current=await a.apply(retry.proof);
  assert.deepEqual(current.applied[0],retry.applied[0]);
  assert.deepEqual(current.applied.map(x=>x.id),[1,2,3]);
  for(const item of current.applied){
    assert.match(item.checksum,/^[0-9a-f]{64}$/);
    assert.ok(item.appliedAt>0);
    assert.equal(item.outcome,"applied");
  }
  assert.deepEqual(await a.apply(current.proof),current);
  assert.equal((await a.query("SELECT * FROM relationship_migrations")).length,3);
  assert.deepEqual(await snapshot(),original);
  assert.deepEqual(await a.io.read(file),bytes);
  assert.deepEqual(await b.inspect(),peer);
  let restored=false;
  a.io.restore=async()=>{restored=true};
  await assert.rejects(recover(a.io,before),/history changed/);
  assert.equal(restored,false);
});

test("both operators resume the same history but cannot replay one another's approvals",async t=>{
  const [a]=await stores(t);
  await legacy(a);
  const feature=reviewed=>relationshipUpgrade(a.reg,a.resolve,reviewed);
  const preview=await a.inspect(),limited=await feature();
  assert.notEqual(limited.digest,preview.proof);
  await assert.rejects(feature(preview.proof),/Review/);
  await assert.rejects(a.apply(limited.digest),/Review/);
  const interrupted=async worker=>{
    if((await a.query("SELECT name FROM sqlite_schema WHERE name='relationship_migrations'")).length)
      throw Error("Stopped after the first version");
    return a.resolve(worker);
  };
  await assert.rejects(relationshipUpgrade(a.reg,interrupted,limited.digest),/Stopped/);
  const retry=await a.inspect();
  assert.equal(retry.version,1);
  const current=await a.apply(retry.proof);
  assert.deepEqual(current.applied[0],retry.applied[0]);
  const installed=await feature();
  assert.equal(installed.ready,true);
  assert.equal(installed.reason,"disabled");
  assert.deepEqual(installed.applied,current.applied.slice(0,2).map(({outcome,...step})=>step));
  await assert.rejects(feature(limited.digest),/Review/);
  a.reg.releaseD1={...current.ledger,owner:"wrong"};
  await assert.rejects(feature(),/history changed/);
  assert.equal((await a.inspect()).hold,"receipt");
  assert.equal((await a.query("SELECT * FROM relationship_migrations")).length,3);
});

test("the pre-layout exception requires the complete earlier schema and a separate review",async t=>{
  const [a]=await stores(t);
  await legacy(a);
  const feature=()=>relationshipUpgrade(a.reg,a.resolve);
  const original=await a.inspect();
  a.reg.preLayout=true;
  await assert.rejects(feature(),/schema/);
  await a.query("DROP INDEX original_layout_by_project");
  await assert.rejects(feature(),/schema/);
  await a.query("DROP TABLE original_tab_layouts");
  delete a.reg.preLayout;
  assert.equal((await a.inspect()).hold,"baseline");
  await assert.rejects(feature(),/schema/);
  a.reg.preLayout=true;
  a.reg.baseline=original.baseline;
  await assert.rejects(feature(),/schema/);
  delete a.reg.baseline;
  await assert.rejects(a.apply(original.proof),/Review/);
  assert.equal((await feature()).version,0);
  await a.query("DROP TRIGGER record_edit");
  await assert.rejects(feature(),/schema/);
  assert.equal((await a.inspect()).hold,"baseline");
  assert.deepEqual(await a.query("SELECT name FROM sqlite_schema WHERE name GLOB 'relationship_*'"),[]);
});

test("preflight refuses wrong or shared resources and changed schemas without writing",async t=>{
  const [a,b]=await stores(t);
  await legacy(a);
  const initial=await a.inspect();
  assert.equal(initial.version,0);
  for(const key of ["organization","uuid","worker","database","bucket","client"]){
    let opened=false;
    await assert.rejects(inspectD1Fleet([a.reg,{...b.reg,[key]:a.reg[key]}],async()=>{opened=true}),/Ambiguous/);
    assert.equal(opened,false);
  }
  const resolve=async worker=>{
    if(worker===b.reg.worker)throw Error("sensitive provider detail");
    return a.live;
  };
  const report=await inspectD1Fleet([b.reg,a.reg],resolve);
  assert.equal(report[0].reason,"held");
  assert.equal(report[0].proof,undefined);
  assert.doesNotMatch(JSON.stringify(report),/sensitive|example.org|private fixture/);
  assert.deepEqual(report[1],initial);
  a.live.store.managed=true;
  await assert.rejects(a.apply(initial.proof),/registration/);
  a.live.store.managed=false;
  a.live.drain=async()=>false;
  await assert.rejects(a.apply(initial.proof),/Drain/);
  a.live.drain=async()=>{await a.query("DROP TRIGGER record_edit");return true};
  await assert.rejects(a.apply(initial.proof),/schema/);
  assert.equal((await a.inspect()).reason,"held");
  assert.deepEqual(await a.query("SELECT name FROM sqlite_schema WHERE name GLOB 'relationship_*'"),[]);
});

test("the reviewed storage pair, recovery epoch and deployed history cannot be swapped",async t=>{
  const [a]=await stores(t);
  await legacy(a);
  const plan=await a.inspect();
  const id=a.reg.uuid;
  a.live.database.uuid=crypto.randomUUID();
  await assert.rejects(a.apply(plan.proof),/registration/);
  a.live.database.uuid=id;
  a.live.store.creation_date="replacement";
  await assert.rejects(a.apply(plan.proof),/registration/);
  a.live.store.creation_date=a.reg.created;
  const epoch=crypto.randomUUID();
  a.live.drain=async()=>{
    await a.live.FILES.put(holdKey,epoch);
    await a.live.FILES.put(readyKey,epoch);
    return true;
  };
  await assert.rejects(a.apply(plan.proof),/Recovery epoch/);
  assert.equal((await a.inspect()).version,0);
  await assert.rejects(a.apply(plan.proof),/Review/);
  const current=await a.apply((await a.inspect()).proof);
  a.reg.releaseD1=current.ledger;
  await a.query("DROP TABLE relationship_receipts");
  assert.equal((await a.inspect()).reason,"held");
  await assert.rejects(a.apply(current.proof),/history/);
  assert.equal((await a.query("SELECT * FROM relationship_migrations")).length,3);
});

test("a reviewed portal keeps its approved profile and viewer choices through migration",async t=>{
  const {db,files,client,slug,profile,viewers,dispose}=await portalFixture();
  t.after(dispose);
  const a=registration(client,db,files);
  const campaign=await campaignSchema(a.query,{client,slug},true);
  a.reg.organization=campaign.organization;
  a.reg.portalDigest=await checksum(new TextEncoder().encode(JSON.stringify(profile)));
  a.live.bindings[0]={name:"PORTAL_DIGEST",type:"plain_text",text:a.reg.portalDigest};
  const site={target:{client,slug},defaults:portalTabs,receipt:{viewerRoster:signature([...viewers].sort())}};
  await assert.rejects(relationshipUpgrade(a.reg,a.resolve),/registered, seeded/);
  const prior=await reviewedSnapshot(a.query,site,owner);
  const plan=await a.inspect();
  assert.equal(plan.version,0);
  a.live.bindings[0].text="a".repeat(64);
  await assert.rejects(a.apply(plan.proof),/Binding mismatch/);
  a.live.bindings[0].text=a.reg.portalDigest;
  const installed=await a.apply(plan.proof);
  const current=await reviewedSnapshot(a.query,site,owner);
  assert.deepEqual(current.ledger,installed.ledger);
  assert.equal(current.reviewed,prior.reviewed);
  assert.notEqual(current.hash,prior.hash);
  site.receipt.releaseD1=structuredClone(current.ledger);
  site.receipt.releaseD1.applied[0].checksum="b".repeat(64);
  await assert.rejects(reviewedSnapshot(a.query,site,owner),/Installed D1 history/);
});

test("the full base Workspace schema is recognized and changed definitions fail closed",async t=>{
  const {db,bucket,dispose}=await fixture(undefined,{manager:true});
  t.after(dispose);
  const a=registration("rudi",db,bucket);
  await seed(a);
  const first=await a.inspect();
  assert.equal(first.reason,"missing");
  assert.equal((await a.apply(first.proof)).version,3);
  await a.query("ALTER TABLE members ADD COLUMN extra TEXT");
  assert.equal((await a.inspect()).reason,"held");
});

test("legacy activity remains valid and only the full base pilot extension is accepted",async t=>{
  const [store]=await stores(t);
  const a=registration("rudi",store.live.DB,store.live.FILES);
  const statements=file=>readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8").trim().split(/;\n\n/);
  await initialize(a.query);
  await seed(a);
  for(const sql of statements("activity"))await a.query(sql);
  const legacy=await a.inspect();
  assert.equal(legacy.reason,"missing");
  const [first,...rest]=statements("agent-activity");
  await a.query(first);
  assert.equal((await a.inspect()).hold,"baseline");
  for(const sql of rest)await a.query(sql);
  const upgraded=await a.inspect();
  assert.equal(upgraded.reason,"missing");
  assert.notEqual(upgraded.baseline,legacy.baseline);
  assert.deepEqual(await a.query("SELECT revision FROM projects"),[{revision:"r1"}]);
  assert.deepEqual(await a.query("SELECT project FROM agent_pilots"),[]);
  assert.equal((await store.inspect()).hold,"baseline");
});
