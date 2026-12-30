import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {simulator,localServer} from "../local.mjs";
import {sampleOrigin,sampleOwner} from "../sandbox.mjs";
import {fleet} from "../release-fixture.mjs";
import {consume} from "../production-approval.mjs";
import {hash,mainHead,approvedRun,readArchive} from "../stage-candidate.mjs";
import {storage,configuration,target} from "../stage-state.mjs";

test("sandbox requires its own origin, signed owner and audience, blocks external actions",async t=>{
  const {mf,token}=await simulator();
  t.after(()=>mf.dispose());
  const auth=await token();
  const get=(path,jwt=auth,site=sampleOrigin)=>mf.dispatchFetch(site+path,{headers:{"Cf-Access-Jwt-Assertion":jwt}});
  assert.equal((await get("/","")).status,401);
  assert.equal((await get("/",await token("intruder@example.org"))).status,403);
  assert.equal((await get("/",await token(sampleOwner,"other"))).status,401);
  assert.equal((await get("/",auth,"https://workspace.learnrudi.com")).status,404);
  assert.equal((await get("/")).status,200);
  const post=(action,path="/workspace/api",Origin=sampleOrigin)=>mf.dispatchFetch(sampleOrigin+path,
    {method:"POST",headers:{"Cf-Access-Jwt-Assertion":auth,Origin,"Content-Type":"application/json"},body:JSON.stringify({action})});
  const list=await (await post("list")).json();
  assert.equal(list.email,sampleOwner);
  assert.equal(list.plans.length,2);
  const sample=await get("/workspace/plans/"+list.plans[0].slug);
  assert.equal(sample.status,200);
  const html=await sample.text();
  assert.match(html,/<body [^>]*data-activity="enabled"/);
  assert.doesNotMatch(html,/<body [^>]*data-manager-id=/);
  assert.equal((await get("/workspace/task-manager/1")).status,404);
  assert.equal((await post("change","/workspace/task-manager/1")).status,404);
  assert.equal((await post("list","/workspace/api","https://other.invalid")).status,403);
  for(const action of ["accept","invite","grantHuman","workspace","unknown"])assert.equal((await post(action)).status,403);
  for(const suffix of ["github","permissions","file-links"])assert.equal((await post("change","/workspace/plans/"+list.plans[0].slug+"/"+suffix)).status,404);
  const mixed=await simulator(null,{HOST:"workspace.learnrudi.com"});
  t.after(()=>mixed.mf.dispose());
  assert.equal((await mixed.mf.dispatchFetch(sampleOrigin)).status,503);
});

test("both verified staging emails share one sample owner and reject everyone else",async t=>{
  const email="example@learnrudi.com";
  const link={app:"app",aud:"aud",domain:target.host,alternate:email,owner:sampleOwner,
    policy:"pair",original:"single"};
  const state={db:"demo",app:"app",aud:"aud",issuer:"issuer",webOwner:link};
  const config=configuration(state,sampleOwner,sha);
  const values=Object.fromEntries(config.bindings.map(b=>[b.name,b.text]));
  assert.equal(values.STAGE_OWNER,email);
  assert.equal(values.STAGE_FALLBACK,sampleOwner);
  for(const patch of [{app:"other"},{aud:"wrong"},{domain:"other.invalid"},{owner:"changed"},
      {alternate:"other@example.org"},{policy:"single"}])
    assert.throws(()=>configuration({...state,webOwner:{...link,...patch}},sampleOwner,sha),/registration/);
  const {mf,token}=await simulator(null,{STAGE_OWNER:email,STAGE_FALLBACK:sampleOwner});
  t.after(()=>mf.dispose());
  async function request(login,aud){
    return mf.dispatchFetch(sampleOrigin+"/workspace/api",{method:"POST",body:JSON.stringify({action:"list"}),
      headers:{Origin:sampleOrigin,"Content-Type":"application/json","Cf-Access-Jwt-Assertion":await token(login,aud)}});
  }
  for(const login of [email,sampleOwner]){
    const res=await request(login);
    assert.equal(res.status,200);
    const list=await res.json();
    assert.equal(list.email,sampleOwner);
    assert.equal(list.plans.length,2);
    assert.equal((await request(login,"other")).status,401);
  }
  assert.equal((await request("unlisted@learnrudi.com")).status,403);
});

test("localhost rejects cross-site posts and unexpected host names",async t=>{
  const server=await localServer();
  t.after(()=>server.close());
  const site="http://127.0.0.1:"+server.address().port;
  for(const origin of ["",site+"0","https://other.invalid"]){
    const res=await fetch(site+"/workspace/api",{method:"POST",headers:{origin},body:"{}"});
    assert.equal(res.status,403);
  }
  assert.equal((await fetch(site,{headers:{"sec-fetch-site":"cross-site"}})).status,403);
  const {get}=await import("node:http");
  await new Promise((resolve,reject)=>get(site,{headers:{host:"forged.invalid"}},res=>{
    res.resume();
    res.statusCode===403?resolve():reject(Error("Unexpected Host accepted"));
  }).on("error",reject));
});

const sha="a".repeat(40),source="synthetic build",digest=hash(source);
function temporary(t){
  const dir=mkdtempSync(join(tmpdir(),"sample-release-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

const repository={id:1502514107,full_name:"learnrudi/rudi-projects",private:false,fork:false,default_branch:"main"};
test("staging and approval require the original public repository at either approved name",()=>{
  const head={ref:"refs/heads/main",object:{type:"commit",sha}};
  const read=project=>mainHead(path=>path===""?project:head);
  assert.equal(read(repository),sha);
  assert.equal(read({...repository,full_name:"learnrudi/rudi-workspace"}),sha);
  for(const patch of [{id:42},{default_branch:"release"},{full_name:"other/rudi-projects"},{private:true},{fork:true}])
    assert.throws(()=>read({...repository,...patch}),/Unexpected Workspace/);
});

test("only successful merged main push with all required checks can stage",()=>{
  const ci={id:77,status:"completed",conclusion:"success",path:".github/workflows/projects.yml",event:"push",
    head_branch:"main",head_sha:sha,repository,head_repository:repository};
  const jobs=["Test and verify standalone editor","Package tested web Worker",...[1,2,3].map(n=>"Browser checks ("+n+" of 3)")]
    .map(name=>({name,conclusion:"success",head_sha:sha}));
  const merged=[{merge_commit_sha:sha,merged_at:"now",base:{repo:ci.repository,ref:"main"}}];
  const get=path=>path===""?repository:path.includes("/pulls")?merged:path.includes("/jobs")?{jobs}:{workflow_runs:[ci]};
  assert.equal(approvedRun(sha,get),77);
  const next={...repository,full_name:"learnrudi/rudi-workspace"};
  const renamed=path=>path===""?next:path.includes("/pulls")?[{...merged[0],base:{repo:next,ref:"main"}}]:
    path.includes("/jobs")?{jobs}:{workflow_runs:[{...ci,repository:next,head_repository:next}]};
  assert.equal(approvedRun(sha,renamed),77);
  assert.throws(()=>approvedRun(sha,path=>path===""?next:get(path)),/merged main PR/);
  for(const patch of [{event:"pull_request"},{status:"in_progress"},{conclusion:"failure"},{head_branch:"fork"},{head_sha:"b".repeat(40)},{repository:{id:2}}]){
    const previous={...ci};
    Object.assign(ci,patch);
    assert.throws(()=>approvedRun(sha,get));
    Object.assign(ci,previous);
  }
  jobs.pop();
  assert.throws(()=>approvedRun(sha,get),/check missing/);
  merged.pop();
  assert.throws(()=>approvedRun(sha,get),/merged main PR/);
});

test("zip integrity, revision, Worker and schema must all match",t=>{
  const dir=temporary(t);
  writeFileSync(join(dir,"worker.mjs"),source);
  writeFileSync(join(dir,"candidate.json"),JSON.stringify({sha,digest,schema:"reviewed"}));
  execFileSync("zip",["-q","build.zip","worker.mjs","candidate.json"],{cwd:dir});
  const data=readFileSync(join(dir,"build.zip"));
  const tag="sha256:"+hash(data);
  assert.equal(readArchive(data,tag,sha,"reviewed").source,source);
  assert.throws(()=>readArchive(data,"other",sha,"reviewed"));
  assert.throws(()=>readArchive(data,tag,sha,"old"));
  assert.throws(()=>readArchive(data,tag,"bad","reviewed"));
});

test("dedicated staging storage cannot adopt unrelated resources",async()=>{
  const api=async path=>path.startsWith("/d1")?[{name:target.database,uuid:"existing"}]:{buckets:[]};
  await assert.rejects(storage(api,{}),/ownership/);
  const config=configuration({db:"sample",aud:"test",issuer:"sample"},sampleOwner,sha);
  assert.ok(config.bindings.every(b=>b.name.startsWith("STAGE_")));
});

test("production refuses absent, stale, mismatched and replayed approval before rollout",async t=>{
  const dir=temporary(t);
  const state={sha,build:digest,releaseVersion:"v1"};
  const {run,writes}=fleet(t,{approve:()=>consume(state,dir)});
  await run(false);
  await assert.rejects(run(true,source,true),/Production held/);
  assert.equal(writes.length,0);
  const file=join(dir,"production-"+sha+"-"+digest+".json");
  const approve=extra=>writeFileSync(file,JSON.stringify({sha,digest,version:"v1",time:Date.now(),...extra}));
  for(const change of [{version:"v2"},{digest:"wrong"},{time:0}]){
    approve(change);
    await assert.rejects(run(true,source,true),/approval expired/);
  }
  assert.equal(writes.length,0);
  approve();
  assert.equal((await run(true,source,true))[0].status,"published");
  assert.throws(()=>consume(state,dir),/Production held/);
});

test("staging job promotes only the checked Worker, skips repeats and recovers on drift",async t=>{
  const {sync}=await import("../stage-sync.mjs");
  const {root}=await import("../stage-state.mjs");
  const state={domain:"domain",app:"app",schema:"schema",db:"database",bucketCreated:"date",aud:"aud",
    issuer:"https://sample.cloudflareaccess.com",sha:"0".repeat(40),workerTag:"first",releaseVersion:"first"};
  const record={state,save:patch=>Object.assign(state,patch)};
  const builds={first:configuration(state,sampleOwner,state.sha)};
  let current="first",broken=false;
  const switches=[];
  t.mock.method(globalThis,"fetch",async url=>{
    assert.equal(new URL(url).hostname,target.host);
    return Response.redirect(state.issuer+"/cdn-cgi/access/login/"+target.host);
  });
  const api=async(path,{method="GET",body}={})=>{
    if(path==="/workers/domains")return [{service:target.worker,hostname:target.host,id:"domain",environment:"production"}];
    if(path==="/d1/database?per_page=100")return [{name:target.database,uuid:state.db}];
    if(path==="/r2/buckets")return {buckets:[{name:target.bucket,creation_date:state.bucketCreated}]};
    if(path==="/r2/buckets/"+target.bucket+"/domains/managed")return {enabled:false};
    if(path==="/r2/buckets/"+target.bucket+"/domains/custom")return {domains:[]};
    assert.ok(path.startsWith(root));
    if(path===root+"/subdomain")return {enabled:false,previews_enabled:false};
    if(path===root+"/deployments?per_page=100")return {deployments:[{versions:[{version_id:current,percentage:100}]}]};
    if(path===root+"/deployments"){
      assert.equal(method,"POST");
      current=body.versions[0].version_id;
      switches.push(current);
      return {};
    }
    if(path===root+"/versions"){
      assert.equal(method,"POST");
      const id=broken?"bad":"next";
      builds[id]=JSON.parse(body.get("metadata"));
      return {id};
    }
    if(path.startsWith(root+"/versions/")){
      const id=path.split("/").pop();
      const {bindings,compatibility_date}=builds[id];
      return {id,resources:{script:{etag:id},bindings,script_runtime:{compatibility_date}}};
    }
    assert.equal(path,root);
    return Buffer.from(broken?"mismatch":source);
  };
  const update=()=>sync({api,email:sampleOwner},record,()=>broken?"b".repeat(40):sha,()=>({source,digest,run:99}));
  await update();
  assert.equal(state.sha,sha);
  await update();
  assert.deepEqual(switches,["next"]);
  broken=true;
  await assert.rejects(update(),/Previous Worker confirmed/);
  assert.deepEqual(switches,["next","bad","next"]);
  assert.equal(state.sha,sha);
});
