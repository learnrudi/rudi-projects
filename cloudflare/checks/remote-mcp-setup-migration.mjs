import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {directorySchema} from "../directory-migration.mjs";
import {permissions} from "../recovery-access.mjs";
import {setupSchema} from "../remote-mcp/setup-migration.mjs";

test("Owner migration is additive, retryable and cannot create an organization grant",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const run=(sql,values=[])=>db.prepare(sql).all(...values);
  assert.equal(await setupSchema(run),false);
  assert.equal(run("SELECT * FROM sqlite_schema").length,0);
  for(const file of ["schema","manager","activity","directory"])db.exec(readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8"));
  let writes=0;
  await assert.rejects(setupSchema((sql,values)=>{
    if(sql.startsWith("CREATE")&&++writes===3)throw Error("interrupted");
    return run(sql,values);
  },true),/interrupted/);
  assert.equal(await setupSchema(run,true),true);
  assert.equal(await setupSchema(run),true);
  assert.equal(run("SELECT * FROM workspace_owners").length,0);
  const before=await permissions(run);
  for(const table of ["workforce_capabilities","workforce_sources","workforce_policies","workforce_programs"])
    assert.deepEqual(before[table],[]);
  run("INSERT INTO workforce_sources(owner,source_id,connector,resource,enabled) VALUES('test','example','git','sample',1)");
  assert.notDeepEqual((await permissions(run)).workforce_sources,before.workforce_sources);
  assert.throws(()=>run("INSERT INTO workspace_preconditions VALUES(0)"),/Workforce preview changed/);
  assert.equal(await setupSchema(run,true),true);
});

test("Setup migration holds on unexpected definitions before writing",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec("CREATE TABLE workspace_support(unexpected TEXT)");
  await assert.rejects(setupSchema((sql,values=[])=>db.prepare(sql).all(...values),true),/Unexpected setup/);
  assert.equal(db.prepare("SELECT * FROM sqlite_schema").all().length,1);
});

test("directory preflight accepts reviewed Workforce additions and rejects drift or unknown objects",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const run=(sql,values=[])=>db.prepare(sql).all(...values);
  for(const file of ["schema","manager","activity","directory"])db.exec(readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8"));
  assert.equal(await directorySchema(run),true);
  assert.equal(await setupSchema(run,true),true);
  assert.equal(await directorySchema(run),true);
  db.exec("CREATE TABLE workforce_extra(id TEXT)");
  await assert.rejects(directorySchema(run,true),/Unexpected directory schema/);
  db.exec("DROP TABLE workforce_extra; ALTER TABLE workforce_sources ADD COLUMN unexpected TEXT");
  await assert.rejects(directorySchema(run),/Unexpected directory schema/);
  await assert.rejects(setupSchema(run),/Unexpected setup schema/);
});
