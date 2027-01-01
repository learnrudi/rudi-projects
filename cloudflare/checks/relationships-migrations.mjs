import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {inspectRelationshipSchema,migrateRelationships,readRelationshipSchema} from "../relationships-schema.mjs";
import {inspectD1SchemaStatus,readD1SchemaStatus} from "../schema-upgrades.mjs";
import {createD1SchemaHistory} from "../schema-history.mjs";
import {relationshipMigrationPlan} from "../relationships-migrations.mjs";

const slug="same-initiative";
const peerOrg="a1b2c3d4-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const otherOrg="a1b2c3d4-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const peerClient="synthetic";
const layout=readFileSync(new URL("../schema.sql",import.meta.url),"utf8");
const lookup="SELECT slug,client,revision,document FROM projects";
const tables="SELECT name FROM sqlite_schema WHERE name GLOB 'relationship_*' ORDER BY name";
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const rows=async (db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const read=db=>readRelationshipSchema(db,"rudi");

async function fixture(t){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {}",
    compatibilityDate:"2026-08-01",d1Databases:["DB","PEER"]}));
  t.after(()=>mf.dispose());
  async function store(binding,client){
    const db=await mf.getD1Database(binding);
    for(const sql of layout.trim().split(/;\n\n/))await run(db,sql);
    await run(db,"INSERT INTO projects VALUES (?,?,?, ?,1,'example','2026-12-30')",
      slug,client,"baseline",JSON.stringify({name:"Same initiative",client}));
    await run(db,"INSERT INTO members VALUES (?,'owner@example.org','owner',1)",slug);
    return db;
  }
  return {db:await store("DB","rudi"),peer:await store("PEER",peerClient)};
}

async function register(db,organization){
  await run(db,`CREATE TABLE client_workspace_identity (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),client TEXT NOT NULL UNIQUE,organization TEXT NOT NULL UNIQUE)`);
  if(organization)await run(db,"INSERT INTO client_workspace_identity VALUES (1,?,?)",peerClient,organization);
}

function interrupt(db,handle){
  const writes=new WeakSet();
  return {
    prepare(sql){
      const statement=db.prepare(sql);
      if(sql.startsWith("CREATE TABLE "))writes.add(statement);
      return statement;
    },
    batch(statements){
      return statements.some(statement=>writes.has(statement))?handle(statements):db.batch(statements);
    }
  };
}

test("preview and explicit install preserve same-named legacy initiatives in separate D1 stores",async t=>{
  const {db,peer}=await fixture(t);
  await register(peer,peerOrg);
  const baseline=await rows(db,lookup),peerBaseline=await rows(peer,lookup);
  const preview=await read(db);
  assert.equal(preview.reason,"missing");
  const untracked=await readD1SchemaStatus(db,"rudi");
  assert.equal(untracked.version,0);
  assert.deepEqual(untracked.applied,[]);
  assert.deepEqual(untracked.pending.map(s=>s.outcome),["pending","pending","pending"]);
  assert.deepEqual(preview.pending.map(s=>s.id),[1,2]);
  assert.deepEqual(preview.pending.map(s=>s.checksum),[
    "06a94cdc230b52bf30ee2c025301cbbb45261fc2188da698fccf590c44ca5237",
    "c557582f52f2ea6f7a506b300945e69572d0facc7bfa5b7729be5c2d7bb17975"
  ]);
  assert.deepEqual(await rows(db,tables),[]);

  assert.equal((await read(peer)).reason,"wrong-store");
  await assert.rejects(migrateRelationships(peer,"rudi"),/wrong-store/);
  assert.deepEqual(await rows(peer,tables),[]);

  const installed=await migrateRelationships(db,"rudi");
  assert.deepEqual(installed.applied.map(({appliedAt,...step})=>step),preview.pending);
  assert.ok(installed.applied.every(step=>Number.isSafeInteger(step.appliedAt)&&step.appliedAt>0));
  assert.equal(installed.ready,true);
  assert.equal(installed.reason,"disabled");
  assert.equal(installed.enabled,false);
  assert.equal(installed.opportunities,false);
  const tracked=await readD1SchemaStatus(db,"rudi");
  assert.equal(tracked.reason,"pending");
  assert.deepEqual(tracked.pending.map(s=>s.id),[3]);
  assert.equal(tracked.organization,"rudi");
  assert.deepEqual(tracked.applied.map(({outcome,...step})=>{
    assert.equal(outcome,"applied");
    return step;
  }),installed.applied);
  assert.deepEqual(await inspectD1SchemaStatus((sql,args)=>rows(db,sql,...args),"rudi"),tracked);
  await assert.rejects(run(db,"INSERT OR REPLACE INTO relationship_migrations(id,organization,checksum) VALUES (1,'rudi',?)",
    "a".repeat(64)),/already exists/);
  assert.deepEqual(await migrateRelationships(db,"rudi"),installed);
  assert.deepEqual(await inspectRelationshipSchema((sql,args)=>rows(db,sql,...args),"rudi"),installed);
  assert.deepEqual(await rows(db,lookup),baseline);
  assert.deepEqual(await rows(peer,lookup),peerBaseline);

  assert.equal((await readRelationshipSchema(peer,peerOrg)).reason,"wrong-store");
  assert.equal((await readRelationshipSchema(peer,peerOrg,"different-client")).reason,"wrong-store");
  const installedPeer=await migrateRelationships(peer,peerOrg,peerClient);
  assert.equal(installedPeer.reason,"disabled");
  assert.deepEqual(await inspectRelationshipSchema((sql,args)=>rows(peer,sql,...args),peerOrg,peerClient),installedPeer);
  assert.equal((await readRelationshipSchema(db,peerOrg,peerClient)).reason,"wrong-store");
  assert.equal((await read(peer)).reason,"wrong-store");
  await run(db,"UPDATE projects SET revision='normal-save' WHERE slug=?",slug);
  assert.deepEqual(await rows(db,"SELECT project,revision FROM edits"),[{project:slug,revision:"normal-save"}]);
  assert.deepEqual(await rows(peer,lookup),peerBaseline);
});

test("a future shared D1 upgrade reuses the verified Relationships ledger",async t=>{
  const {db,peer}=await fixture(t);
  await register(peer,peerOrg);
  await migrateRelationships(db,"rudi");
  const original=await readD1SchemaStatus(db,"rudi");
  const plan=[...relationshipMigrationPlan,{id:3,name:"add-shared-fixture",
    schema:["CREATE TABLE workspace_fixture_meta (version INTEGER PRIMARY KEY)"]}];
  const shared=createD1SchemaHistory(plan,["relationship_","workspace_fixture_"]);
  const preview=await shared.read(db,"rudi");
  assert.equal(preview.reason,"pending");
  assert.deepEqual(preview.applied,original.applied);
  assert.deepEqual(preview.pending.map(({id,outcome})=>({id,outcome})),[{id:3,outcome:"pending"}]);

  const corrupt=db.prepare("SELECT json('invalid')");
  await assert.rejects(shared.upgrade(interrupt(db,sql=>db.batch([...sql,corrupt])),"rudi"),/step 3/);
  assert.deepEqual(await shared.read(db,"rudi"),preview);
  assert.deepEqual(await rows(db,"SELECT name FROM sqlite_schema WHERE name='workspace_fixture_meta'"),[]);
  const checkpoint=await shared.upgrade(db,"rudi",undefined,undefined,2);
  assert.deepEqual(checkpoint,preview);

  const current=await shared.upgrade(db,"rudi");
  assert.equal(current.reason,"current");
  assert.equal(current.version,3);
  assert.deepEqual(current.applied.slice(0,2),original.applied);
  assert.equal(current.applied[2].outcome,"applied");
  assert.ok(current.applied[2].appliedAt>0);
  assert.deepEqual(await shared.upgrade(db,"rudi"),current);
  assert.deepEqual(await rows(db,"SELECT id,organization FROM relationship_migrations ORDER BY id"),
    [1,2,3].map(id=>({id,organization:"rudi"})));
  assert.equal((await readD1SchemaStatus(db,"rudi")).reason,"drift");
  assert.equal((await shared.read(peer,peerOrg,peerClient)).reason,"missing");

  await run(db,"CREATE INDEX unexpected_fixture ON workspace_fixture_meta (version)");
  assert.equal((await shared.read(db,"rudi")).reason,"drift");
});

test("D1 step batches roll back on failure and resume after an uncertain commit",async t=>{
  const {db}=await fixture(t);
  const corruptRead=db.prepare("SELECT json('invalid')");
  await assert.rejects(migrateRelationships(interrupt(db,sql=>db.batch([...sql,corruptRead])),"rudi"),/step 1/);
  assert.equal((await read(db)).reason,"missing");
  assert.deepEqual(await rows(db,tables),[]);

  let step=0;
  const failSecond=interrupt(db,sql=>db.batch(++step===2?[...sql,corruptRead]:sql));
  await assert.rejects(migrateRelationships(failSecond,"rudi"),/step 2/);
  const partial=await read(db);
  assert.equal(partial.reason,"pending");
  assert.deepEqual(partial.applied.map(s=>s.id),[1]);
  assert.deepEqual(partial.pending.map(s=>s.id),[2]);
  await assert.rejects(run(db,"UPDATE relationship_settings SET enabled=1"),/migration incomplete/);
  assert.ok((await rows(db,tables)).every(({name})=>/^relationship_(migrations|settings)/.test(name)));

  let retries=0;
  const uncertain=interrupt(db,async sql=>{
    retries++;
    await db.batch(sql);
    throw Error("Synthetic reply loss");
  });
  const final=await migrateRelationships(uncertain,"rudi");
  assert.equal(retries,1);
  assert.equal(final.reason,"disabled");
  assert.deepEqual(final.applied[0],partial.applied[0]);
  assert.deepEqual(final.applied.map(s=>s.id),[1,2]);
});

test("concurrent D1 migrations accept one ordered ledger and refuse a competing organization",async t=>{
  const {db,peer}=await fixture(t);
  const same=await Promise.all([migrateRelationships(db,"rudi"),migrateRelationships(db,"rudi")]);
  assert.deepEqual(same[0],same[1]);
  await register(peer,peerOrg);
  const different=await Promise.allSettled([migrateRelationships(peer,peerOrg,peerClient),
    migrateRelationships(peer,otherOrg,peerClient)]);
  assert.deepEqual(different.map(result=>result.status),["fulfilled","rejected"]);
  const stored=await rows(peer,"SELECT id,organization FROM relationship_migrations ORDER BY id");
  assert.deepEqual(stored,[{id:1,organization:peerOrg},{id:2,organization:peerOrg}]);
});

const changedIdentity=[
  ["a different organization","UPDATE client_workspace_identity SET organization='"+otherOrg+"'"],
  ["a different client","UPDATE client_workspace_identity SET client='other-client'"],
  ["a revoked registration","DELETE FROM client_workspace_identity"],
  ["a removed registration table","DROP TABLE client_workspace_identity"]
];
for(const [change,sql] of changedIdentity){
  test(change+" stops the whole migration step",async t=>{
    const {peer}=await fixture(t);
    await register(peer,peerOrg);
    const changed=interrupt(peer,async statements=>{
      await run(peer,sql);
      return peer.batch(statements);
    });
    await assert.rejects(migrateRelationships(changed,peerOrg,peerClient),/wrong-store/);
    assert.deepEqual(await rows(peer,tables),[]);
  });
}

test("post-install reads close after client registration is revoked",async t=>{
  const {peer}=await fixture(t);
  await register(peer,peerOrg);
  await migrateRelationships(peer,peerOrg,peerClient);
  await run(peer,"UPDATE relationship_settings SET enabled=1");
  assert.equal((await readRelationshipSchema(peer,peerOrg,peerClient)).enabled,true);
  await run(peer,"DELETE FROM client_workspace_identity");
  const state=await readRelationshipSchema(peer,peerOrg,peerClient);
  assert.equal(state.reason,"wrong-store");
  assert.equal(state.enabled,false);
});

test("unbound, drifted and unsupported stores remain closed",async t=>{
  const {db,peer}=await fixture(t);
  assert.equal((await readRelationshipSchema(peer,peerOrg,peerClient)).reason,"wrong-store");
  await assert.rejects(migrateRelationships(peer,peerOrg,peerClient),/wrong-store/);
  await register(peer);
  assert.equal((await readRelationshipSchema(peer,peerOrg,peerClient)).reason,"wrong-store");
  assert.equal((await read(peer)).reason,"wrong-store");
  await assert.rejects(migrateRelationships(peer,"rudi"),/wrong-store/);
  await run(db,"CREATE TABLE relationship_records (id TEXT PRIMARY KEY)");
  assert.equal((await read(db)).reason,"drift");
  await assert.rejects(migrateRelationships(db,"rudi"),/drift/);
  await run(db,"DROP TABLE relationship_records");

  await migrateRelationships(db,"rudi");
  await run(db,"CREATE INDEX extra ON relationship_records (version)");
  assert.equal((await read(db)).reason,"drift");
  await assert.rejects(migrateRelationships(db,"rudi"),/drift/);
  await run(db,"DROP INDEX extra");

  const [{sql}]=await rows(db,"SELECT sql FROM sqlite_schema WHERE name='relationship_migrations_no_update'");
  await run(db,"DROP TRIGGER relationship_migrations_no_update");
  await run(db,"UPDATE relationship_migrations SET checksum=? WHERE id=1","a".repeat(64));
  await run(db,sql);
  assert.equal((await read(db)).reason,"drift");
  await assert.rejects(migrateRelationships(db,"rudi"),/drift/);
});

test("D1 enforces feature dependencies, tenant links and append-only evidence",async t=>{
  const {db}=await fixture(t);
  await migrateRelationships(db,"rudi");
  await assert.rejects(run(db,"UPDATE relationship_settings SET opportunities=1"),/CHECK constraint/);
  await run(db,"UPDATE relationship_settings SET enabled=1,opportunities=1");
  const current=await read(db);
  assert.equal(current.reason,"ready");
  assert.equal(current.opportunities,true);
  await assert.rejects(run(db,"UPDATE relationship_settings SET organization='unregistered'"),/immutable/);
  const record="INSERT INTO relationship_records(organization,project,id,version,value) VALUES (?,?,'record',1,'{}')";
  await run(db,record,"rudi",slug);
  await assert.rejects(run(db,record,"peer",slug),/FOREIGN KEY constraint/);
  await assert.rejects(run(db,record,"rudi","missing-project"),/FOREIGN KEY constraint/);

  const event=`INTO relationship_events(organization,project,actor,request_id,record_id,version,action,created_at)
    VALUES ('rudi',?,'actor','request','record',1,'upsert',1)`;
  const receipt=`INTO relationship_receipts(organization,project,actor,request_id,record_id,version,fingerprint)
    VALUES ('rudi',?,'actor','request','record',1,'digest')`;
  for(const [table,insert] of [["relationship_events",event],["relationship_receipts",receipt]]){
    await run(db,"INSERT "+insert,slug);
    await assert.rejects(run(db,"INSERT OR REPLACE "+insert,slug),/already exists/);
    await assert.rejects(run(db,"UPDATE "+table+" SET version=2"),/immutable/);
    await assert.rejects(run(db,"DELETE FROM "+table),/retained/);
    assert.deepEqual(await rows(db,"SELECT version FROM "+table),[{version:1}]);
  }
  await run(db,"UPDATE relationship_settings SET enabled=0,opportunities=0");
  assert.equal((await read(db)).reason,"disabled");
});
