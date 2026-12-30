import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner} from "../workspace-fixture.mjs";
import {simulator} from "../local.mjs";
import {sampleOrigin} from "../sandbox.mjs";
import {holdKey,readyKey} from "../recovery-gate.mjs";
import {migrateRelationships} from "../relationships-schema.mjs";

const route="/workspace/relationships/capabilities";
const alias="https://workspace.learnrudi.com";
const staff="staff@example.org";
const guest="viewer@outside.example";
const status=(schemaReady,enabled=false,opportunitiesEnabled=false)=>({schemaReady,enabled,opportunitiesEnabled});

async function setup(t){
  const worker=await fixture(undefined,{shared:"guests"});
  t.after(worker.dispose);
  for(const email of [owner,staff])await worker.db.prepare(
    "INSERT INTO organization_accounts(organization,email) VALUES('rudi',?)").bind(email).run();
  return worker;
}

async function capabilities(response){
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control"),/no-store/);
  assert.match(response.headers.get("content-type"),/^application\/json\b/);
  return response.json();
}

test("Capabilities reflect verified schema and flags without installing or changing them",async t=>{
  const {db,send}=await setup(t);
  const read=async() => capabilities(await send(route));
  const tables=()=>db.prepare("SELECT name FROM sqlite_schema WHERE name GLOB 'relationship_*' ORDER BY name").all();
  assert.deepEqual(await read(),{...status(false),reason:"schema-unavailable"});
  assert.deepEqual((await tables()).results,[]);
  await migrateRelationships(db,"rudi");
  assert.deepEqual(await read(),status(true));
  const originalTables=(await tables()).results;
  const settings=async()=>(await db.prepare("SELECT * FROM relationship_settings").all()).results;
  const originalSettings=await settings();

  assert.equal((await send(route,owner,{enabled:true,opportunitiesEnabled:true})).status,405);
  assert.equal((await send("/workspace/relationships/fixture",owner,{enabled:true})).status,404);
  assert.equal((await send("/workspace/api",owner,{action:"relationshipFixture",enabled:true})).status,403);
  assert.deepEqual((await tables()).results,originalTables);
  assert.deepEqual(await settings(),originalSettings);

  await db.prepare("UPDATE relationship_settings SET enabled=1").run();
  assert.deepEqual(await read(),status(true,true));
  await db.prepare("UPDATE relationship_settings SET opportunities=1").run();
  const enabled=await settings();
  assert.deepEqual(await read(),status(true,true,true));
  assert.deepEqual(await capabilities(await send(route,owner,undefined,alias,"online",undefined,undefined,alias)),
    status(true,true,true));
  assert.deepEqual(await settings(),enabled);
});

test("Capabilities require the base Workspace owner and stop during a recovery hold",async t=>{
  const {db,send,bucket}=await setup(t);
  await migrateRelationships(db,"rudi");
  assert.equal((await send(route,"")).status,401);
  assert.equal((await send(route,staff)).status,404);
  assert.equal((await send(route,guest,undefined,undefined,"guests")).status,401);
  assert.equal((await send(route,guest)).status,403);
  assert.equal((await send(route+"?organization=studio")).status,404);
  await db.prepare("UPDATE organization_accounts SET enabled=0 WHERE email=?").bind(owner).run();
  assert.equal((await send(route)).status,403);
  await db.prepare("UPDATE organization_accounts SET enabled=1 WHERE email=?").bind(owner).run();
  await db.prepare("DELETE FROM organization_accounts WHERE email=?").bind(owner).run();
  assert.equal((await send(route)).status,403);
  await db.prepare("INSERT INTO organization_accounts(organization,email) VALUES('rudi',?)").bind(owner).run();
  const epoch=crypto.randomUUID();
  await bucket.put(holdKey,epoch);
  assert.equal((await send(route)).status,503);
  await bucket.put(readyKey,crypto.randomUUID());
  assert.equal((await send(route)).status,503);
  await bucket.put(readyKey,epoch);
  assert.deepEqual(await capabilities(await send(route)),status(true));
});

test("A signed-in staging sample owner cannot see Relationships capabilities",async t=>{
  const {mf,token,db}=await simulator();
  t.after(()=>mf.dispose());
  await migrateRelationships(db,"rudi");
  const headers={"Cf-Access-Jwt-Assertion":await token()};
  assert.equal((await mf.dispatchFetch(sampleOrigin,{headers})).status,200);
  assert.equal((await mf.dispatchFetch(sampleOrigin+route,{headers})).status,404);
});
