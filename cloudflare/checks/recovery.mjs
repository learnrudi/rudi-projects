import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {createPlan} from "../../src/plan.mjs";
import {decompose,hydrate} from "../storage.mjs";
import {fixture,owner} from "../workspace-fixture.mjs";
import {holdKey,readyKey,servingEpoch,whileAvailable} from "../recovery-gate.mjs";
import {capturePoint,recover,finishRecovery,gateReader} from "../recovery.mjs";

async function setup(t){
  const db=new DatabaseSync(":memory:"),objects=new Map();
  t.after(()=>db.close());
  for(const name of ["schema","workspace","activity","manager"])
    db.exec(readFileSync(new URL("../"+name+".sql",import.meta.url),"utf8"));
  const query=async(sql,args=[])=>db.prepare(sql).all(...args);
  const plan=createPlan("Orchard","2027-01");
  plan.library={folders:[],items:[0,1,2].map(i=>({id:"item"+i,title:"File "+i,filename:i+".txt",data:btoa("revision one "+i)}))};
  const {document,files}=await decompose(plan,"orchard");
  for(const [key,data]of files)objects.set(key,data);
  await query("INSERT INTO projects(slug,client,revision,document,active) VALUES('orchard','rudi-online','r1',?,1)",[document]);
  db.exec(`INSERT INTO members VALUES('orchard','owner','owner',1),('orchard','reader','viewer',1),('orchard','removed','viewer',1);
    INSERT INTO library_shares VALUES('link','example','orchard','owner',NULL,'[{}]',1,9999999999999,NULL);
    CREATE TABLE drill_app_grants(id TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
    INSERT INTO drill_app_grants VALUES('old',1),('kept',1);`);
  const read=async key=>objects.get(key)??null;
  const io={scope:"isolated",query,read,put:async(k,b)=>objects.set(k,b),
    bookmark:async()=>{db.exec("SAVEPOINT baseline");return "original"},
    retain:async r=>{io.receipt=r},drain:async()=>true,
    restore:async bookmark=>{
      assert.equal(bookmark,"original");
      db.exec("ROLLBACK TO baseline");
      await assert.rejects(servingEpoch(gateReader(read)),/incomplete/);
      assert.equal((await query("SELECT count(*) AS n FROM members WHERE enabled=1"))[0].n,3);
      await io.afterRollback?.();
    }};
  const point=await capturePoint(io);
  db.exec(`UPDATE members SET enabled=0 WHERE email='removed';
    UPDATE library_shares SET revoked=100;
    UPDATE drill_app_grants SET enabled=0 WHERE id='old';
    UPDATE projects SET revision='r2',edited_by='owner',edited_at='now';`);
  return {io,objects,point,keys:[...files.keys()],query,db};
}

test("guarded rollback repairs missing and changed files and denies every revived grant",async t=>{
  const {io,objects,point,keys,query}=await setup(t);
  objects.delete(keys[0]);
  objects.set(keys[1],Buffer.from("damaged"));
  objects.set("orphan",Buffer.from("never expose"));
  const report=await recover(io,point);
  assert.deepEqual(report,{denied:3,repaired:2,files:3,bytes:42});
  assert.equal(await servingEpoch(gateReader(io.read)),io.receipt.id);
  const rows=await query("SELECT email FROM members WHERE enabled=1 ORDER BY email");
  assert.deepEqual(rows.map(r=>r.email),["owner","reader"]);
  assert.equal((await query("SELECT id FROM library_shares WHERE revoked IS NULL")).length,0);
  assert.deepEqual((await query("SELECT id FROM drill_app_grants WHERE enabled=1")).map(r=>r.id),["kept"]);
  const bucket={get:async key=>({size:objects.get(key).length,arrayBuffer:async()=>objects.get(key)})};
  const [row]=await query("SELECT document FROM projects");
  const restored=await hydrate(bucket,"orchard",row.document);
  assert.deepEqual(restored.library.items.map(f=>atob(f.data)),[0,1,2].map(i=>"revision one "+i));
  assert.ok(objects.has("orphan"));
  await assert.rejects(finishRecovery(io,io.receipt),/already released/);
});

for(const [label,damage,reason] of [
  ["withdrawal ledger missing",({io,objects})=>objects.delete("recovery/v1/runs/"+io.receipt.id+".json"),/evidence/],
  ["file receipt modified",({point,objects})=>objects.set("recovery/v1/runs/"+point.id+".json",Buffer.from("{}")),/evidence/],
  ["stale run",({objects})=>objects.set(holdKey,Buffer.from(crypto.randomUUID())),/Wrong recovery run/],
  ["different revision",({db})=>db.exec("UPDATE projects SET revision='other',edited_by='owner',edited_at='now'"),/revision/],
  ["grant outside evidence",({db})=>db.exec("DELETE FROM members WHERE email='reader'"),/Permissions/],
  ["schema drift",({db})=>db.exec("CREATE TABLE new_rights(id INTEGER)"),/schema/],
  ["tab permissions changed",({db})=>db.exec("INSERT INTO original_tab_layouts VALUES('orchard','[]')"),/Permissions/]
])test("no release with "+label,async t=>{
  const state=await setup(t);
  state.io.afterRollback=()=>damage(state);
  await assert.rejects(recover(state.io,state.point),reason);
  await assert.rejects(servingEpoch(gateReader(state.io.read)),/incomplete/);
});

test("no data returned during failed repair, pinned retry rechecks files and grants",async t=>{
  const {io,objects,point,keys}=await setup(t);
  const archive="recovery/v1/files/"+keys[0].split("/").at(-1);
  const copy=objects.get(archive);
  objects.delete(keys[0]);objects.set(archive,Buffer.from("bad"));
  await assert.rejects(recover(io,point),/independent copy/);
  await assert.rejects(servingEpoch(gateReader(io.read)),/incomplete/);
  objects.set(archive,copy);
  const result=await finishRecovery(io,io.receipt);
  assert.equal(result.repaired,1);
  assert.equal(await servingEpoch(gateReader(io.read)),io.receipt.id);
});

test("no restore before drain or with a foreign point",async t=>{
  const {io,point}=await setup(t);
  await assert.rejects(recover({...io,scope:"wrong"},point),/identity/);
  io.drain=async()=>false;
  await assert.rejects(recover(io,point),/drained/);
  assert.equal(io.receipt,undefined);
  await assert.rejects(servingEpoch(gateReader(io.read)),/incomplete/);
});

test("in-flight response cannot cross an entire recovery",async t=>{
  const {io,point}=await setup(t);
  await assert.rejects(whileAvailable({FILES:gateReader(io.read)},()=>recover(io,point)),/epoch changed/);
});

test("bundled Worker blocks signed-in pages, updates, guest and public files until verified",async t=>{
  const {send,visit,bucket,dispose}=await fixture();
  t.after(dispose);
  const id=crypto.randomUUID();
  await bucket.put(holdKey,id);
  for(const result of [await send("/workspace"),await send("/workspace/api",owner,{}),
      await send("/shared/plans/example"),await visit("/s")]){
    assert.equal(result.status,503);
    const ref=result.headers.get("X-Workspace-Reference");
    assert.match(ref,/^[a-f0-9]{32}$/);
    assert.ok((await result.text()).includes(ref));
    assert.match(result.headers.get("cache-control"),/no-store/);
  }
  await bucket.put(readyKey,crypto.randomUUID());
  assert.equal((await send("/workspace")).status,503);
  await bucket.put(readyKey,id);
  assert.equal((await send("/workspace")).status,200);
  await bucket.delete(holdKey);
  assert.equal((await send("/workspace")).status,503);
});

test("operator rejects other accounts, replaced storage and public access before writing",async()=>{
  const {recoveryOperator}=await import("../recovery-operator.mjs");
  const target={account:"test",database:"isolated",uuid:crypto.randomUUID(),bucket:"test-files",created:"initial"};
  const controls={drain:async()=>true,retain:async()=>{}};
  const store={name:target.bucket,creation_date:target.created};
  let enabled=true;
  const api=async(path,options)=>{
    assert.equal(options,undefined);
    if(path.startsWith("/d1/"))return {uuid:target.uuid,name:target.database};
    if(path.endsWith("/managed"))return {enabled};
    if(path.endsWith("/custom"))return {domains:[]};
    return store;
  };
  assert.throws(()=>recoveryOperator({account:"other",api},target,controls),/authorization/);
  const operator=recoveryOperator({account:"test",api},target,controls);
  await assert.rejects(operator.capture(),/exposed/);
  enabled=false;
  store.creation_date="replacement";
  await assert.rejects(operator.restorePoint({}),/changed/);
  await assert.rejects(operator.resume({}),/changed/);
});

test("operation snapshots include immutable R2 result references and detect changed run history",async t=>{
  const {db,objects,io}=await setup(t);
  const {inventory}=await import("../recovery-files.mjs");
  const {checksum}=await import("../storage.mjs");
  const record=crypto.randomUUID(),bytes=new TextEncoder().encode("Result"),digest=await checksum(bytes);
  const key="projects/orchard/runs/"+record+"/"+digest;
  objects.set(key,bytes);
  db.prepare("INSERT INTO operation_records(project,record,kind,version,document,actor,request_key,fingerprint,action) VALUES('orchard',?,'run',1,?,'owner','request','hash','submit')")
    .run(record,JSON.stringify({steps:[{digest}]}));
  const before=await inventory(io.query);
  assert.ok(before.files.some(file=>file.key===key));
  db.exec("UPDATE operation_records SET version=2");
  assert.notDeepEqual(await inventory(io.query),before);
});

test("recovery includes setup receipts and never restores a revoked organization grant",async t=>{
  const {db,io}=await setup(t);
  const {inventory}=await import("../recovery-files.mjs");
  const {permissions,reconcile}=await import("../recovery-access.mjs");
  const before=await inventory(io.query);
  db.exec("INSERT INTO workspace_setups(organization,owner,actor,request_key,fingerprint,receipt) VALUES('demo','owner','sub','request','digest','{}')");
  assert.notDeepEqual(await inventory(io.query),before);
  const current=await permissions(io.query);
  db.exec("INSERT INTO workspace_owners VALUES('demo','issuer','sub','owner',1,1,'v1')");
  assert.equal(await reconcile(io.query,current),1);
  assert.equal(db.prepare("SELECT enabled FROM workspace_owners").get().enabled,0);
});

test("recovery checks archived unit identities and cleanup receipts",async t=>{
  const {db,io}=await setup(t);
  const {permissions}=await import("../recovery-access.mjs");
  db.exec("INSERT INTO workspace_unit_settings VALUES('unit-owner',1,'enabled')");
  const before=await permissions(io.query);
  db.exec("INSERT INTO workspace_unit_archive(id,owner,name,name_key,revision) VALUES('retired','unit-owner','Old','old',2)");
  db.exec("INSERT INTO workspace_unit_receipts(owner,request_key,actor,fingerprint,receipt) VALUES('unit-owner','request','sub','digest','{}')");
  const after=await permissions(io.query);
  assert.notDeepEqual(after.workspace_unit_archive,before.workspace_unit_archive);
  assert.notDeepEqual(after.workspace_unit_receipts,before.workspace_unit_receipts);
});
