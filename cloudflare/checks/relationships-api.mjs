import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {createPlan} from "../../src/plan.mjs";
import {packGrant,presentation} from "../initiative-policy.mjs";
import {holdKey} from "../recovery-gate.mjs";
import {migrateRelationships} from "../relationships-schema.mjs";
import {relationshipCapabilities,writeRelationshipFixture} from "../relationships.mjs";

const actor={email:"owner@example.org",sub:"signed-owner"};
const issuer="https://example.cloudflareaccess.com";
const secondary="4e00e1b3-5337-4a35-acb8-19ee94f3da8e";
const inactive={schemaReady:false,enabled:false,opportunitiesEnabled:false};
const disabled={...inactive,schemaReady:true};
const rudi={organization:"rudi",client:"rudi-online",project:"relationship-fixture-orchard",synthetic:true};
const other={...rudi,organization:secondary,client:"dedicated"};
const original={requestId:"request-one",recordId:"fixture-contact",expectedVersion:0,value:"First"};

const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();

async function setup(t,scopes=[rudi]){
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response()}}",
    compatibilityDate:"2026-08-01",d1Databases:scopes.map((_,index)=>"DB"+index),r2Buckets:scopes.map((_,index)=>"FILES"+index)}));
  t.after(()=>mf.dispose());
  return Promise.all(scopes.map(async (scope,index)=>{
    const DB=await mf.getD1Database("DB"+index),FILES=await mf.getR2Bucket("FILES"+index);
    for(const file of ["schema","workspace"]){
      const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
      for(const statement of sql.trim().split(/;\n\n/))await DB.prepare(statement).run();
    }
    const env=scope.organization==="rudi"?{DB,FILES,CLIENT:"rudi",HOST:"rudi-projects.learnrudi.com",ACCESS_ISSUER:issuer,
      WORKSPACE_OWNER:actor.email,WORKSPACE_AUD:"workspace",ACCESS_AUD:"owner"}:
      {DB,FILES,CLIENT:scope.client,ORGANIZATION:scope.organization,ACCESS_ISSUER:issuer};
    const document=JSON.stringify(createPlan("Orchard","2027-01","campaign"));
    for(const slug of [scope.project,"relationship-fixture-elsewhere","regular-campaign"]){
      await run(DB,"INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'r1',?,1)",slug,scope.client,document);
      await run(DB,"INSERT INTO members(project,email,role) VALUES(?,?,'owner')",slug,actor.email);
    }
    if(scope.organization!=="rudi"){
      await run(DB,`CREATE TABLE client_workspace_identity (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), client TEXT NOT NULL UNIQUE, organization TEXT NOT NULL UNIQUE)`);
      await run(DB,"INSERT INTO client_workspace_identity VALUES(1,?,?)",scope.client,scope.organization);
      await run(DB,`INSERT INTO workspace_owners(organization,issuer,subject,email,enabled,can_create,revision)
        VALUES(?,?,?,?,1,0,'r1')`,scope.organization,issuer,actor.sub,actor.email);
    }
    return env;
  }));
}

async function activate(env,scope){
  await migrateRelationships(env.DB,scope.organization,env.CLIENT);
  await run(env.DB,"UPDATE relationship_settings SET enabled=1 WHERE organization=?",scope.organization);
}

async function values(env){
  const rows=await env.DB.batch([
    env.DB.prepare("SELECT organization,project,id,version,value FROM relationship_records ORDER BY id"),
    env.DB.prepare("SELECT organization,project,actor,request_id,record_id,version,action FROM relationship_events ORDER BY version,request_id"),
    env.DB.prepare("SELECT organization,project,actor,request_id,record_id,version FROM relationship_receipts ORDER BY version,request_id")
  ]);
  return rows.map(row=>row.results);
}

function interceptBatch(env,matches,hook){
  return {...env,DB:{withSession(options){
    const session=env.DB.withSession(options);
    const statements=new WeakMap();
    return {prepare(sql){
      const statement=session.prepare(sql);
      statements.set(statement,sql);
      return statement;
    },batch:batch=>matches(batch.map(statement=>statements.get(statement)))?
      hook(session,batch):session.batch(batch)};
  }}};
}

const interceptWrite=(env,hook)=>interceptBatch(env,sql=>sql.length===5,hook);

test("capabilities use the authenticated registration, ready schema and recovery gate",async t=>{
  const [env]=await setup(t);
  const capabilities=(identity=actor,scope=rudi)=>relationshipCapabilities(env,identity,scope);
  assert.deepEqual(await capabilities(),{status:200,data:{...inactive,reason:"schema-unavailable"}});
  assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name GLOB 'relationship_*'").first("n"),0);
  assert.equal((await capabilities({...actor,email:"reader@example.org"})).status,403);
  assert.equal((await capabilities({...actor,sub:""})).status,403);
  assert.equal((await capabilities(actor,{...rudi,client:"foreign"})).status,403);
  assert.equal((await capabilities(actor,other)).status,403);
  await migrateRelationships(env.DB,"rudi",env.CLIENT);
  assert.deepEqual(await capabilities(),{status:200,data:disabled});
  await assert.rejects(run(env.DB,"UPDATE relationship_settings SET opportunities=1"),/CHECK constraint failed/);
  await run(env.DB,"UPDATE relationship_settings SET enabled=1");
  assert.deepEqual(await capabilities(),{status:200,data:{...disabled,enabled:true}});
  await run(env.DB,"UPDATE relationship_settings SET opportunities=1");
  assert.deepEqual(await capabilities(),{status:200,data:{schemaReady:true,enabled:true,opportunitiesEnabled:true}});
  await run(env.DB,"UPDATE organization_accounts SET enabled=0 WHERE email=?",actor.email);
  assert.equal((await capabilities()).status,403);
  await run(env.DB,"UPDATE organization_accounts SET enabled=1 WHERE email=?",actor.email);
  await env.FILES.put(holdKey,crypto.randomUUID());
  assert.deepEqual(await capabilities(),{status:503,data:{...inactive,reason:"recovery-hold"}});
  assert.equal((await writeRelationshipFixture(env,actor,rudi,original)).status,503);
  assert.deepEqual(await values(env),[[],[],[]]);
});

test("fixture updates are scoped, versioned and idempotent under concurrent retries",async t=>{
  const [env]=await setup(t);
  const write=(input,scope=rudi)=>writeRelationshipFixture(env,actor,scope,input);
  await migrateRelationships(env.DB,"rudi",env.CLIENT);
  assert.equal((await write(original)).status,403);
  await activate(env,rudi);
  assert.equal((await write({...original,actor:"spoofed"})).status,400);
  assert.equal((await write({...original,organization:secondary})).status,400);
  assert.equal((await write({...original,recordId:"real-contact"})).status,400);
  assert.equal((await write(original,{...rudi,synthetic:false})).status,403);
  assert.equal((await write(original,{...rudi,project:"regular-campaign"})).status,403);
  const created=await Promise.all([write(original),write(original)]);
  assert.deepEqual(created.map(row=>row.data.duplicate).sort(),[false,true]);
  assert.ok(created.every(row=>row.status===200&&row.data.version===1));
  assert.equal((await write({...original,value:"Conflicting replay"})).status,409);
  const elsewhere={...rudi,project:"relationship-fixture-elsewhere"};
  assert.equal((await write(original,elsewhere)).status,409);
  assert.equal((await write({...original,requestId:"unseen-key",expectedVersion:1},elsewhere)).status,403);

  const update={...original,requestId:"request-two",expectedVersion:1,value:"Second"};
  const updates=await Promise.all([write(update),write({...update,requestId:"request-competing"})]);
  assert.deepEqual(updates.map(row=>row.status).sort(),[200,409]);
  assert.deepEqual(await write(original),{status:200,data:{recordId:original.recordId,version:1,duplicate:true}});
  assert.equal((await write({...original,requestId:"stale-key"})).status,409);
  const [records,events,receipts]=await values(env);
  assert.deepEqual(records,[{organization:"rudi",project:rudi.project,id:original.recordId,version:2,value:"Second"}]);
  assert.deepEqual(events.map(({actor:subject,record_id,version,action})=>[subject,record_id,version,action]),
    [[actor.sub,original.recordId,1,"fixture-write"],[actor.sub,original.recordId,2,"fixture-write"]]);
  assert.deepEqual(events.map(({action,...event})=>event),receipts);
});

test("writes and receipts disappear behind a disabled feature, member, initiative or tab",async t=>{
  const [env]=await setup(t);
  const {DB}=env;
  const write=(input=original)=>writeRelationshipFixture(env,actor,rudi,input);
  await activate(env,rudi);
  assert.equal((await write()).status,200);
  for(const [block,restore] of [
    ["UPDATE relationship_settings SET enabled=0","UPDATE relationship_settings SET enabled=1"],
    ["UPDATE organization_accounts SET enabled=0","UPDATE organization_accounts SET enabled=1"],
    ["UPDATE members SET enabled=0","UPDATE members SET enabled=1"],
    ["UPDATE members SET role='contributor'","UPDATE members SET role='owner'"],
    ["UPDATE members SET role='viewer'","UPDATE members SET role='owner'"],
    ["UPDATE projects SET active=0","UPDATE projects SET active=1"],
    ["UPDATE projects SET client='foreign'","UPDATE projects SET client='rudi-online'"],
    ["UPDATE projects SET document=json_set(document,'$.type','project')","UPDATE projects SET document=json_set(document,'$.type','campaign')"],
    [`UPDATE projects SET document=json_set(document,'$.capabilities',json('["deliverables"]'))`,"UPDATE projects SET document=json_remove(document,'$.capabilities')"],
    [`UPDATE projects SET document=json_set(document,'$.tabs',json('[{"id":"prospects","visible":false},{"id":"pipeline","visible":true}]'))`,
      `UPDATE projects SET document=json_set(document,'$.tabs',json('[{"id":"prospects","visible":true}]'))`]
  ]){
    await run(DB,block);
    assert.deepEqual(await write(),{status:403,data:{}},block);
    assert.deepEqual(await write({...original,requestId:"blocked-write",expectedVersion:1}),{status:403,data:{}},block);
    await run(DB,restore);
    assert.equal((await write()).data.duplicate,true,restore);
  }
  const raced=interceptWrite(env,async (db,statements)=>{
    await run(DB,"UPDATE members SET enabled=0 WHERE project=?",rudi.project);
    return db.batch(statements);
  });
  assert.deepEqual(await writeRelationshipFixture(raced,actor,rudi,{...original,requestId:"race-denied",expectedVersion:1}),
    {status:403,data:{}});
  assert.deepEqual((await values(env)).map(rows=>rows.length),[1,1,1]);
});

test("a campaign Manager with Team and Prospects cannot acquire owner access or replay a receipt",async t=>{
  const [env]=await setup(t);
  const {DB}=env;
  await activate(env,rudi);
  assert.equal((await writeRelationshipFixture(env,actor,rudi,original)).status,200);
  const before=await values(env);
  const tabs=["team","prospects"];
  const grant=packGrant({tabs,policy:{role:"manager",first:"prospects"}});
  const manager={email:"manager@example.org",sub:"signed-manager"};
  await run(DB,"INSERT INTO members VALUES(?,?,'viewer',1)",rudi.project,manager.email);
  await run(DB,"UPDATE members SET role='viewer' WHERE project=? AND email=?",rudi.project,actor.email);
  for(const user of [manager,actor]){
    await run(DB,"INSERT INTO project_tab_access VALUES(?,?,NULL,?,1,'admin','now')",rudi.project,user.email,grant);
    const stored=await DB.prepare("SELECT tabs FROM project_tab_access WHERE project=? AND email=?")
      .bind(rudi.project,user.email).first("tabs");
    assert.equal(presentation(tabs,stored).role,"manager");
    for(const input of [original,{...original,requestId:"new-manager-write",expectedVersion:1}]){
      assert.deepEqual(await writeRelationshipFixture(env,user,rudi,input),{status:403,data:{}});
    }
  }
  assert.deepEqual(await relationshipCapabilities(env,manager,rudi),{status:403,data:{}});
  assert.deepEqual(await values(env),before);
});

test("separate organizations can use identical IDs and keys under their own current grants",async t=>{
  const [alpha,beta]=await setup(t,[rudi,other]);
  await Promise.all([activate(alpha,rudi),activate(beta,other)]);
  const betaInput={...original,value:"Second organization"};
  assert.equal((await writeRelationshipFixture(alpha,actor,rudi,original)).status,200);
  assert.equal((await writeRelationshipFixture(beta,actor,other,betaInput)).status,200);
  assert.equal((await writeRelationshipFixture(beta,actor,rudi,original)).status,403);
  assert.equal((await writeRelationshipFixture(alpha,actor,other,betaInput)).status,403);
  assert.equal((await writeRelationshipFixture(beta,{...actor,sub:"claimed-agent"},other,betaInput)).status,403);
  assert.equal((await writeRelationshipFixture({...beta,ACCESS_ISSUER:"https://other.cloudflareaccess.com"},actor,other,betaInput)).status,403);
  assert.equal((await relationshipCapabilities(beta,actor,other)).data.enabled,true);
  await run(alpha.DB,`INSERT INTO workspace_owners(organization,issuer,subject,email,enabled,can_create,revision)
    VALUES(?,?,?,?,1,0,'r1')`,secondary,issuer,actor.sub,actor.email);
  const wrongStore={...beta,DB:alpha.DB};
  assert.deepEqual(await relationshipCapabilities(wrongStore,actor,other),{status:403,data:{}});
  assert.deepEqual(await writeRelationshipFixture(wrongStore,actor,other,betaInput),{status:403,data:{}});
  await run(beta.DB,"UPDATE workspace_owners SET enabled=0");
  assert.equal((await relationshipCapabilities(beta,actor,other)).status,403);
  assert.equal((await writeRelationshipFixture(beta,actor,other,betaInput)).status,403);
  assert.equal((await writeRelationshipFixture(alpha,actor,rudi,original)).data.duplicate,true);
  assert.deepEqual((await values(alpha))[0].map(row=>[row.organization,row.value]),[["rudi","First"]]);
  assert.deepEqual((await values(beta))[0].map(row=>[row.organization,row.value]),[[secondary,"Second organization"]]);
});

test("dedicated requests recheck the registered client before disclosure and before committing",async t=>{
  const [env]=await setup(t,[other]);
  await activate(env,other);
  assert.equal((await writeRelationshipFixture(env,actor,other,original)).status,200);
  const before=await values(env);
  const update={...original,requestId:"request-two",expectedVersion:1};
  const denied={status:403,data:{}};
  const reset=()=>run(env.DB,"UPDATE client_workspace_identity SET client=?,organization=?",other.client,other.organization);
  const clientChanged=()=>run(env.DB,"UPDATE client_workspace_identity SET client='changed'");
  const changeAfterSchema=()=>interceptBatch(env,sql=>sql.some(query=>query?.includes("FROM relationship_migrations ORDER BY")),
    async (db,batch)=>{
      const response=await db.batch(batch);
      await clientChanged();
      return response;
    });
  assert.deepEqual(await relationshipCapabilities(changeAfterSchema(),actor,other),denied);
  await reset();
  assert.deepEqual(await writeRelationshipFixture(changeAfterSchema(),actor,other,original),denied);
  await reset();
  const beforeCommit=interceptWrite(env,async (db,batch)=>{
    await clientChanged();
    return db.batch(batch);
  });
  assert.deepEqual(await writeRelationshipFixture(beforeCommit,actor,other,update),denied);
  await reset();

  await run(env.DB,"UPDATE client_workspace_identity SET organization=?",crypto.randomUUID());
  assert.deepEqual(await relationshipCapabilities(env,actor,other),denied);
  assert.deepEqual(await writeRelationshipFixture(env,actor,other,original),denied);
  await run(env.DB,"DELETE FROM client_workspace_identity");
  assert.deepEqual(await relationshipCapabilities(env,actor,other),denied);
  assert.deepEqual(await writeRelationshipFixture(env,actor,other,update),denied);
  await run(env.DB,"DROP TABLE client_workspace_identity");
  assert.deepEqual(await relationshipCapabilities(env,actor,other),denied);
  assert.deepEqual(await writeRelationshipFixture(env,actor,other,original),denied);
  assert.deepEqual(await values(env),before);
});

test("schema drift and a missing transaction guard fail closed",async t=>{
  const [env]=await setup(t);
  await activate(env,rudi);
  await run(env.DB,"CREATE INDEX relationship_drift ON relationship_records(value)");
  assert.deepEqual(await relationshipCapabilities(env,actor,rudi),
    {status:200,data:{...inactive,reason:"schema-unavailable"}});
  assert.equal((await writeRelationshipFixture(env,actor,rudi,original)).status,403);
  await run(env.DB,"DROP INDEX relationship_drift");
  await run(env.DB,"DROP TRIGGER workspace_guard");
  assert.equal((await writeRelationshipFixture(env,actor,rudi,original)).status,503);
  assert.deepEqual(await values(env),[[],[],[]]);
});

test("failed D1 audit and receipt statements roll back the record and allow a safe retry",async t=>{
  const [env]=await setup(t);
  await activate(env,rudi);
  assert.equal((await writeRelationshipFixture(env,actor,rudi,original)).status,200);
  const before=await values(env);
  const update={...original,requestId:"request-two",expectedVersion:1,value:"Second"};
  for(const [index,replacement] of [[2,"INSERT INTO missing_audit_table VALUES (1)"],[3,"SELECT 1"]]){
    const failing=interceptWrite(env,(db,statements)=>{
      statements[index]=db.prepare(replacement);
      return db.batch(statements);
    });
    assert.equal((await writeRelationshipFixture(failing,actor,rudi,update)).status,503);
    assert.deepEqual(await values(env),before);
  }
  const lostResponse=interceptWrite(env,async(db,statements)=>{
    await db.batch(statements);
    throw Error("Simulated transport loss");
  });
  assert.deepEqual(await writeRelationshipFixture(lostResponse,actor,rudi,update),
    {status:200,data:{recordId:original.recordId,version:2,duplicate:true}});
  assert.equal((await writeRelationshipFixture(env,actor,rudi,update)).data.duplicate,true);
  assert.deepEqual((await values(env)).map(rows=>rows.length),[1,2,2]);
});
