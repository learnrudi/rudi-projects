import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {setupSchema} from "../remote-mcp/setup-migration.mjs";

test("Owner migration is additive, retryable and cannot create an organization grant",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const run=(sql,values=[])=>db.prepare(sql).all(...values);
  assert.equal(await setupSchema(run),false);
  assert.equal(run("SELECT * FROM sqlite_schema").length,0);
  let writes=0;
  await assert.rejects(setupSchema((sql,values)=>{
    if(sql.startsWith("CREATE")&&++writes===3)throw Error("interrupted");
    return run(sql,values);
  },true),/interrupted/);
  assert.equal(await setupSchema(run,true),true);
  assert.equal(await setupSchema(run),true);
  assert.equal(run("SELECT * FROM workspace_owners").length,0);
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
