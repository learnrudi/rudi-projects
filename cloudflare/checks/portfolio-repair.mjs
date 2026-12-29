import test from "node:test";
import assert from "node:assert/strict";
import {portalFixture,owner} from "../portal-fixture.mjs";
import {releaseReviewedPortfolio} from "../portfolio-release.mjs";

const path="/projects/portfolio/gantt";

async function legacyPortal(t){
  const site=await portalFixture({mail:false});
  t.after(site.dispose);
  const {db,client,slug}=site;
  await db.prepare("DROP TABLE portfolio_sources").run();
  await db.prepare("INSERT INTO projects SELECT 'extra',client,revision,document,active,edited_by,edited_at FROM projects WHERE slug=?")
    .bind(slug).run();
  await db.prepare("INSERT INTO members VALUES('extra',?,'owner',1)").bind(owner).run();
  const writes=[];
  const target={worker:"test",host:"studio.example.org",client,slug};
  async function api(url,options){
    if(url==="/workers/scripts/test/deployments?per_page=100")
      return {deployments:[{versions:[{version_id:"stable"}]}]};
    assert.equal(url,"/d1/database/fixture/query");
    const {sql,params}=options.body;
    if(!sql.startsWith("SELECT"))writes.push(sql);
    const statement=db.prepare(sql);
    return [await (params.length?statement.bind(...params):statement).all()];
  }
  const entry={target,operator:{api,email:owner},receipt:{db:"fixture",privateProjects:["extra"]},
    build:"current",previous:"stable",change:false,before:{hash:"reviewed"}};
  const release=proof=>releaseReviewedPortfolio(async()=>entry,proof!==undefined,proof);
  return {...site,entry,writes,release};
}

test("a current reviewed Worker can repair the owner portfolio without changing the viewer or mappings",async t=>{
  const {send,editor,viewers,read,db,release,writes}=await legacyPortal(t);
  const grants=await read();
  assert.equal((await send(editor)).status,200);
  assert.equal((await send(path)).status,503);
  const plan=await release();
  assert.equal(plan.worker,"current");
  assert.equal(plan.portfolioSources,"missing");
  assert.equal(plan.profiles,"current");
  assert.equal(plan.status,"planned");
  await assert.rejects(release("stale"),/exact portfolio/);
  assert.deepEqual(writes,[]);
  assert.equal((await release(plan.proof)).status,"published");
  assert.equal((await send(path)).status,200);
  assert.equal((await send(path,viewers[0],undefined,"view")).status,401);
  assert.equal((await send(path,viewers[0])).status,403);
  assert.deepEqual(await read(),grants);
  assert.equal(await db.prepare("SELECT count(*) FROM portfolio_sources").first("count(*)"),0);
  await assert.rejects(release(plan.proof),/exact portfolio/);
  const current=await release();
  assert.equal(current.status,"current");
  assert.equal((await release(current.proof)).status,"current");
  assert.equal(writes.length,1);
  assert.match(writes[0],/^CREATE TABLE portfolio_sources /);
});

test("profile storage needs the reviewed proof and a matching schema",async t=>{
  const {db,release,writes}=await legacyPortal(t);
  const before=await release();
  await db.prepare("DROP TABLE workspace_profiles").run();
  const plan=await release();
  assert.equal(plan.profiles,"missing");
  await assert.rejects(release(before.proof),/exact portfolio/);
  assert.deepEqual(writes,[]);
  assert.equal((await release(plan.proof)).profiles,"current");
  assert.equal(writes.length,2);
  await db.prepare("DROP TABLE workspace_profiles").run();
  await db.prepare("CREATE TABLE workspace_profiles (name TEXT)").run();
  await assert.rejects(release(),/Unexpected workspace profile schema/);
  assert.equal(writes.length,2);
});

test("portfolio repair stops on version drift, changed inventory or a conflicting schema",async t=>{
  const {db,entry,release,writes}=await legacyPortal(t);
  entry.previous="changed";
  const stale=await release();
  await assert.rejects(release(stale.proof),/traffic changed/);
  entry.previous="stable";
  const plan=await release();
  entry.before.hash="changed";
  await assert.rejects(release(plan.proof),/exact portfolio/);
  await db.prepare("CREATE TABLE portfolio_sources (slug TEXT)").run();
  await assert.rejects(release(),/Unexpected portfolio source schema/);
  await assert.rejects(release(plan.proof),/Unexpected portfolio source schema/);
  assert.deepEqual(writes,[]);
});

test("a legacy portal can add empty initiative grants only under a reviewed proof",async t=>{
  const {db,release,writes,read}=await legacyPortal(t);
  const original=await read();
  const before=await release();
  await db.prepare("DROP TABLE portal_initiative_access").run();
  const plan=await release();
  assert.equal(plan.initiativeAccess,"missing");
  await assert.rejects(release(before.proof),/exact portfolio/);
  assert.deepEqual(writes,[]);
  assert.equal((await release(plan.proof)).initiativeAccess,"current");
  assert.equal(writes.length,2);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM portal_initiative_access").first("n"),0);
  assert.deepEqual(await read(),original);
  assert.equal((await release()).status,"current");
});
