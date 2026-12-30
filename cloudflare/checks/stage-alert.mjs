import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {mkdtemp,readdir,readFile,rm} from "node:fs/promises";
import {realpathSync} from "node:fs";
import {collectStaging} from "../stage-monitor.mjs";
import {openMonitor} from "../monitor-store.mjs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {schema,seed} from "../stage-data.mjs";
import {sampleOrigin} from "../sandbox.mjs";
import {target} from "../stage-state.mjs";
import {alertModules,alertPackage,checkAlertBindings} from "../stage-alert-package.mjs";

const modules=await alertModules();
const owner="responder@learnrudi.com",fallback="fallback@example.org";
const issuer="https://test.cloudflareaccess.com",aud="test";
const state={sha:"a".repeat(40),build:modules.digest,verified:true,run:1,app:"app",aud,issuer,db:"db",
  workerTag:"pinned",releaseVersion:"prior",webOwner:{app:"app",domain:target.host,aud,owner:fallback,
    policy:"stage",original:"previous",alternate:owner}};
const approval={mode:"email",worker:target.worker,sha:state.sha,digest:modules.digest,entryDigest:modules.entryDigest,
  previous:state.releaseVersion,recipient:owner,run:crypto.randomUUID().replaceAll("-",""),expires:Date.now()+600000};

test("staging package pins both modules, owner, single destination, version and expiration",async()=>{
  const {config,body}=alertPackage(state,fallback,modules,approval);
  assert.equal(await body.get("worker.mjs").text(),modules.base);
  assert.equal(await body.get("stage-alert.mjs").text(),modules.entry);
  assert.ok(!modules.base.includes("/workspace/monitor-drill"));
  for(const change of [{mode:"other"},{mode:undefined},{worker:"other"},{recipient:"other@example.org"},{sha:"b".repeat(40)},
    {previous:"foreign"},{entryDigest:"changed"},{digest:"changed"},{run:"bad"},{expires:0},{expires:Date.now()+1800000}])
    assert.throws(()=>alertPackage(state,fallback,modules,{...approval,...change}),/Review/);
  const bindings=structuredClone(config.bindings);
  checkAlertBindings(bindings,config.bindings);
  bindings.at(-1).allowed_destination_addresses.push("other@example.org");
  assert.throws(()=>checkAlertBindings(bindings,config.bindings),/differs/);
});

async function local(t,mode="email"){
  const dir=await mkdtemp(join(tmpdir(),"stage-alert-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"sample",alg:"RS256",use:"sig"};
  const token=(email=owner)=>new SignJWT({email,sub:email,type:"app",iss:issuer,aud:[aud]})
    .setIssuedAt().setExpirationTime("2m").setProtectedHeader({alg:"RS256",kid:"sample"}).sign(privateKey);
  const {config}=alertPackage(state,fallback,modules,{...approval,mode});
  const bindings=Object.fromEntries(config.bindings.filter(b=>b.type==="plain_text").map(b=>[b.name,b.text]));
  const senders=config.bindings.filter(b=>b.type==="send_email").map(({type,...binding})=>binding);
  assert.equal(senders.length,mode==="email"?1:0);
  const options={
    modules:[{type:"ESModule",path:"stage-alert.mjs",contents:modules.entry},
      {type:"ESModule",path:"worker.mjs",contents:modules.base}],
    compatibilityDate:config.compatibility_date,bindings,resourceTmpPath:dir,
    d1Persist:join(dir,"db"),r2Persist:join(dir,"files"),
    d1Databases:["STAGE_DB"],r2Buckets:["STAGE_FILES"],...(senders.length?{email:{send_email:senders}}:{}),
    outboundService(req){
      assert.equal(req.url,issuer+"/cdn-cgi/access/certs");
      return Response.json({keys:[jwk]});
    }
  };
  const mf=new Miniflare(convertV4MiniflareOptions(options));
  t.after(()=>mf.dispose());
  async function rollback(){
    const {STAGE_DRILL,...plain}=bindings;
    const {email,...previous}=options;
    await mf.setOptions(convertV4MiniflareOptions({...previous,bindings:plain,modules:options.modules.slice(1)}));
  }
  const db=await mf.getD1Database("STAGE_DB");
  for(const statement of schema())await db.prepare(statement).run();
  await seed((sql,args)=>db.prepare(sql).bind(...args).run());
  const files=await mf.getR2Bucket("STAGE_FILES"),auth=await token();
  const start=(jwt=auth,run=approval.run,origin=sampleOrigin)=>mf.dispatchFetch(sampleOrigin+"/workspace/monitor-drill",
    {method:"POST",headers:{"Cf-Access-Jwt-Assertion":jwt,"X-Workspace-Drill":run,Origin:origin}});
  const read=async()=>(await mf.getD1Database("STAGE_DB")).prepare("SELECT revision FROM projects ORDER BY slug").all().then(r=>r.results);
  return {mf,dir,token,auth,start,read,files,rollback};
}

test("signed staging drill claims once, sends one simulated pair and leaves sample data alone",async t=>{
  const {mf,dir,token,auth,start,read,files,rollback}=await local(t);
  const before=await read();
  for(const result of [await start(""),await start(await token(fallback)),await start(await token("other@example.org")),
    await start(auth,"e".repeat(32)),await start(auth,approval.run,"https://other.invalid")])
    assert.equal(result.status,403);
  const key="stage-drills/v1/"+approval.run;
  assert.equal(await files.get(key),null);
  const pair=await Promise.all([start(),start()]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[200,409],JSON.stringify(await Promise.all(pair.map(r=>r.json()))));
  assert.equal((await start()).status,409);
  assert.equal((await mf.dispatchFetch(sampleOrigin+"/workspace/monitor-drill",{
    method:"POST",body:"not accepted",headers:{Origin:sampleOrigin,"Cf-Access-Jwt-Assertion":auth,"X-Workspace-Drill":approval.run}
  })).status,403);
  assert.equal(await (await files.get(key)).text(),"pair-accepted");
  assert.deepEqual(await read(),before);
  const normal=await mf.dispatchFetch(sampleOrigin+"/",{headers:{"Cf-Access-Jwt-Assertion":auth}});
  assert.equal(normal.status,200);
  const paths=(await readdir(dir,{recursive:true})).filter(p=>p.endsWith(".txt"));
  assert.equal(paths.length,2);
  const texts=await Promise.all(paths.map(p=>readFile(join(dir,p),"utf8")));
  assert.equal(texts.filter(s=>s.includes("three distinct errors")).length,1);
  assert.equal(texts.filter(s=>s.includes("Two consecutive checks")).length,1);
  for(const text of texts){
    assert.ok(text.includes(approval.run)&&text.includes(modules.release));
    assert.doesNotMatch(text,/https?:|@|Simulated storage failure|Sample launch|Cf-Access/i);
  }
  await rollback();
  assert.equal((await start()).status,404);
  const restored=await mf.dispatchFetch(sampleOrigin+"/",{headers:{"Cf-Access-Jwt-Assertion":auth}});
  assert.equal(restored.status,200);
  assert.equal(restored.headers.get("X-Workspace-Build"),state.sha);
  assert.deepEqual(await read(),before);
  const retained=await mf.getR2Bucket("STAGE_FILES");
  assert.equal(await (await retained.get(key)).text(),"pair-accepted");
});

test("signed capture has no mail binding and feeds stored delivery after rollback",async t=>{
  const {mf,dir,token,auth,start,read,files,rollback}=await local(t,"capture");
  const before=await read();
  const expected={mode:"capture",run:approval.run,build:state.sha,release:modules.release,expires:approval.expires};
  const directory=join(realpathSync(dir),"capture");
  assert.equal((await start(await token(fallback))).status,403);
  let calls=0;
  const summary=await collectStaging(directory,expected,async (url,init)=>{
    calls++;
    assert.equal(url,sampleOrigin+"/workspace/monitor-drill");
    assert.equal(init.redirect,"error");
    assert.equal(init.body,undefined);
    const response=await mf.dispatchFetch(url,{...init,headers:{...init.headers,"Cf-Access-Jwt-Assertion":auth}});
    const evidence=await response.clone().text();
    assert.doesNotMatch(evidence,/https?:|@|Authorization|Assertion|Simulated storage|Sample launch/);
    return response;
  });
  assert.equal(calls,1);
  assert.equal(summary.failures,4);
  assert.equal(summary.probes,2);
  assert.equal(await (await files.get("stage-drills/v1/"+expected.run)).text(),"captured");
  assert.equal((await start()).status,409);
  await rollback();
  assert.equal((await start()).status,404);
  assert.deepEqual(await read(),before);
  const finalized=openMonitor(directory,expected.run,()=>summary.readyAt);
  try{
    const pair=[...finalized.readCapture()];
    assert.deepEqual(pair.map(row=>row.event),["alert","recovered"]);
    assert.equal(pair[0].incidentId,pair[1].incidentId);
    assert.deepEqual(await finalized.rehearse(),{alerts:1,recoveries:1,duplicates:0,held:0});
  }finally{finalized.close()}
  const again=openMonitor(directory,expected.run,()=>summary.readyAt+1);
  try{assert.deepEqual(await again.rehearse(),{alerts:0,recoveries:0,duplicates:2,held:0})}
  finally{again.close()}
  assert.ok(!(await readdir(dir,{recursive:true})).some(p=>p.endsWith(".eml")));
});
