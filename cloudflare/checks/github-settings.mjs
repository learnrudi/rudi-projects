import test from "node:test";
import assert from "node:assert/strict";
import {examplePlans} from "../../scripts/examples.mjs";
import {separateTeam,fixture,owner,origin} from "../workspace-fixture.mjs";
import {cadence,database,sync} from "../github.mjs";
import {prepareLog,initialFeed} from "../activity-operator.mjs";
import {repository,publicFeed} from "../github-settings.mjs";

const alpha={version:1,repo:"Example/Alpha",repoId:101,branch:"main",merges:[]};
const beta={...alpha,repo:"Example/Beta",repoId:202,branch:"release/v2"};
const merge=(number,merged_at="2025-03-31T15:00:00Z")=>({
  number,merged_at,title:"Work "+number,merge_commit_sha:"a".repeat(40)
});
async function setup(t){
  const feeds=new Map([alpha,beta].map(f=>[f.repo,structuredClone(f)]));
  const calls=[];
  const app=await fixture(url=>{
    calls.push(url);
    const repo=url.split("/").slice(3,5).join("/");
    assert.equal(url,"https://raw.githubusercontent.com/"+repo+"/refs/heads/merge-feed/merges.json");
    return feeds.get(repo)??{};
  },{manager:true});
  t.after(app.dispose);
  const {send,db}=app;
  async function save(plan){
    const response=await send("/workspace/api",owner,{action:"save",plan,teamChoices:separateTeam(plan)});
    assert.equal(response.status,200);
    const {slug}=await response.json(),path="/workspace/plans/"+slug;
    const github=(body,email=owner,from=origin)=>send(path+"/github",email,body,from);
    const settings=async()=>(await github()).json();
    const history=async()=>(await send(path+"/activity")).json();
    const load=async()=>db.prepare("SELECT document,revision FROM projects WHERE slug=?").bind(slug).first();
    const connect=async feed=>{
      const {version}=await settings();
      const check=await github({action:"check",repo:"https://github.com/"+feed.repo+".git",version});
      assert.equal(check.status,200);
      const {repo,repoId,branch}=feed;
      assert.deepEqual(await check.json(),{repo,repoId,branch});
      const accepted=await github({action:"connect",repo,repoId,branch,version});
      assert.equal(accepted.status,200);
      // Replay a fixed historical window without making the test depend on today's date.
      await db.prepare("UPDATE plan_github SET start_at='2025-03-01T00:00:00Z' WHERE project=?").bind(slug).run();
    };
    return {path,slug,github,settings,history,load,connect};
  }
  return {...app,save,calls,feeds};
}

test("all plan types have one creation and one save, owner-only history, and no implicit feed",async t=>{
  const {db,send,save,tick,calls}=await setup(t);
  for(const plan of examplePlans()){
    const {path,slug,github,history,load}=await save(plan);
    await save(plan);
    const old=await load();
    const editor="editor@example.org",viewer="viewer@example.org";
    for(const [email,role] of [[editor,"contributor"],[viewer,"viewer"]]){
      await db.prepare("INSERT INTO members VALUES(?,?,?,1)").bind(slug,email,role).run();
      assert.equal((await send(path+"/activity",email)).status,403);
      assert.equal((await github(undefined,email)).status,403);
      assert.equal((await github({action:"check",repo:alpha.repo,version:null},email)).status,403);
      assert.doesNotMatch(await (await send(path,email)).text(),/data-activity="enabled"/);
    }
    assert.match(await (await send(path)).text(),/data-activity="enabled"/);
    assert.equal((await github()).status,plan.type==="project"?200:403);
    const input=structuredClone(plan);
    input.tasks[0].notes="Confidential change";
    const body={plan:input,revision:old.revision};
    assert.equal((await send(path,editor,body)).status,200);
    assert.equal((await send(path,editor,body)).status,409);
    const log=await history();
    assert.equal(log.github,false);
    assert.deepEqual(log.rows.map(r=>r.details.kind),["edit","create"]);
    assert.equal(log.rows[0].details.role,"contributor");
    assert.doesNotMatch(JSON.stringify(log),/Confidential change|@example/);
  }
  await tick(cadence);
  assert.equal(calls.length,0);
});

test("explicit connections use separate feeds, cutoffs and IDs, with isolated failure and recovery",async t=>{
  const {save,feeds,tick,calls,db}=await setup(t);
  const [plan]=examplePlans();
  const a=await save(plan),b=await save({...plan,name:"Other"}),c=await save({...plan,name:"No feed"});
  const before=await c.load();
  await a.connect(alpha);
  await b.connect(beta);
  assert.equal((await a.history()).github,true);
  assert.equal((await db.prepare("SELECT count(*) n FROM plan_sources").first()).n,0);
  feeds.get(alpha.repo).repoId=999;
  feeds.get(beta.repo).merges=[merge(1),merge(2,"2025-02-01T10:00:00Z"),merge(3,"2099-12-01T10:00:00Z")];
  await tick(cadence);
  assert.ok((await a.settings()).connection.failed);
  assert.equal((await a.history()).rows.length,2);
  const saved=await b.load();
  const imported=JSON.parse(saved.document);
  assert.equal(imported.tasks.at(-1).id,"pr-202-1");
  assert.deepEqual(imported.library.taskLinks,[...examplePlans()[0].library.taskLinks,
    {taskId:"pr-202-1",documentId:"merge-202-1"}]);
  assert.equal((await b.history()).rows[0].details.repo,beta.repo);
  feeds.set(alpha.repo,{...alpha,merges:[merge(1)]});
  await tick(cadence);
  assert.equal((await a.history()).failed,null);
  assert.ok((await a.history()).checked);
  assert.deepEqual(await b.load(),saved);
  assert.equal(JSON.parse((await a.load()).document).tasks.at(-1).id,"pr-101-1");
  assert.deepEqual(await c.load(),before);
  const previous=await a.settings();
  const disconnect={action:"disconnect",version:previous.version};
  assert.equal((await a.github(disconnect)).status,200);
  assert.equal((await a.github(disconnect)).status,409);
  assert.equal((await a.history()).github,false);
  const count=calls.length;
  await tick(cadence);
  assert.equal(calls.length,count+1);
  assert.equal((await a.settings()).connection,null);
  await a.connect(beta);
  await tick(cadence);
  assert.deepEqual(JSON.parse((await a.load()).document).tasks.slice(-2).map(t=>t.id),["pr-101-1","pr-202-1"]);
  assert.deepEqual((await a.history()).rows.map(r=>r.details.kind),["merge","connect","disconnect","merge","connect","create"]);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(a.slug).run();
  assert.equal((await a.github()).status,403);
  const latest=calls.length;
  await tick(cadence);
  assert.equal(calls.length,latest+1);
});

test("untrusted URLs, feed identity drift, stale connections and failed audit cannot authorize imports",async t=>{
  const {save,db,calls,feeds,send}=await setup(t);
  const a=await save(examplePlans()[0]);
  const before=await a.load();
  const check={action:"check",repo:alpha.repo,version:null};
  assert.equal((await a.github(check,owner,"https://invalid.example")).status,403);
  assert.equal((await send(a.path+"/github",owner,undefined,origin,"pilot")).status,401);
  for(const repo of ["https://other.test/a/b","https://github.com/a/b/../c","a/..","a/.","a/b?private","a/b#x","a/b%2fx","user:password@github.com/a/b",42]){
    assert.equal(repository(repo),undefined);
    assert.equal((await a.github({...check,repo})).status,400);
  }
  assert.equal(calls.length,0);
  assert.equal((await a.github({...check,repo:"other/missing"})).status,422);
  assert.equal((await a.github(check)).status,200);
  assert.equal((await a.settings()).connection,null);
  const body={...check,action:"connect",repoId:alpha.repoId,branch:alpha.branch};
  feeds.get(alpha.repo).branch="renamed";
  assert.equal((await a.github(body)).status,409);
  feeds.get(alpha.repo).branch=alpha.branch;
  await db.prepare("CREATE TRIGGER no_event BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'fail log'); END").run();
  assert.equal((await a.github(body)).status,503);
  assert.equal((await a.settings()).connection,null);
  await db.prepare("DROP TRIGGER no_event").run();
  const attempts=await Promise.all([a.github(body),a.github(body)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const {version,connection}=await a.settings();
  const target={...connection,slug:a.slug,client:"rudi-online",version,after:"2025-03-01T00:00:00Z"};
  const io=database(db);
  await assert.rejects(sync({...io,batch:async statements=>{
    assert.equal((await a.github({action:"disconnect",version})).status,200);
    return io.batch(statements);
  }},target,owner,async()=>Response.json({...alpha,merges:[merge(1)]})),/Changed plan/);
  assert.deepEqual(await a.load(),before);
  assert.equal((await a.history()).rows.length,3);
  await assert.rejects(publicFeed(alpha.repo,async()=>new Response("x".repeat(4000001))),/too large/);
});

test("only the pinned public Workspace repository can supply either name",async()=>{
  const {repo,repoId}=initialFeed;
  const current="learnrudi/rudi-workspace";
  const project={id:repoId,full_name:current,private:false,default_branch:"main",fork:false};
  const feed={...alpha,repo,repoId,merges:[merge(1)]};
  const root="https://api.github.com/repositories/"+repoId;
  const request=(metadata,body)=>async(url,options)=>{
    assert.equal(options.redirect,"manual");
    assert.equal(options.headers.Authorization,undefined);
    if(url===root)return Response.json(metadata);
    assert.equal(url,root+"/contents/merges.json?ref=merge-feed");
    assert.equal(options.headers.Accept,"application/vnd.github.raw+json");
    return Response.json(body);
  };
  for(const name of [repo,current]){
    const result=await publicFeed(name,request(project,feed));
    assert.equal(result.repo,current);
    assert.equal(result.events[0].details.url,"https://github.com/"+current+"/pull/1");
    for(const bad of [{id:42},{full_name:"learnrudi/unrelated"},{private:true},{default_branch:"other"},{fork:true}])
      await assert.rejects(publicFeed(name,request({...project,...bad},feed)),/Unexpected Workspace/);
    for(const bad of [{repoId:42},{repo:"learnrudi/unrelated"},{branch:"release"},{merges:[]}])
      await assert.rejects(publicFeed(name,request(project,{...feed,...bad})),/Unexpected merge feed/);
    for(const redirect of [root,root+"/contents/merges.json?ref=merge-feed"]){
      await assert.rejects(publicFeed(name,async url=>url===redirect?
        Response.redirect("https://other.invalid/"):Response.json(project)),/302/);
    }
  }
  await assert.rejects(publicFeed(alpha.repo,async()=>Response.json({...alpha,repoId})),/Unexpected merge feed/);
});

test("the original connection migrates once and disconnect survives repeated releases",async t=>{
  const {save,db,send,tick,calls}=await setup(t);
  const a=await save(examplePlans()[0]);
  const {slug}=initialFeed;
  const run=(query,params=[])=>database(db).rows(query,params);
  await run("INSERT INTO projects(slug,client,revision,document,active) SELECT ?,'rudi','initial',document,1 FROM projects WHERE slug=?",[slug,a.slug]);
  await run("INSERT INTO members VALUES(?,?,'owner',1)",[slug,owner]);
  await run("UPDATE projects SET revision='older',edited_at='2026-10-10',edited_by='test'");
  await prepareLog(run,owner);
  const request=body=>send("/projects/"+slug+"/github",owner,body,origin,"pilot");
  const {version,connection}=await (await request()).json();
  assert.equal(connection.start,initialFeed.after);
  assert.equal((await request({action:"disconnect",version})).status,200);
  await prepareLog(run,owner);
  await prepareLog(run,owner);
  assert.equal((await (await request()).json()).connection,null);
  assert.deepEqual((await a.history()).rows.map(r=>r.details.kind),["legacy","create"]);
  await tick(cadence);
  assert.equal(calls.length,0);
});
