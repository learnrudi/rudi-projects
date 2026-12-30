import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import test from "node:test";
import {exportJWK,generateKeyPair,SignJWT} from "jose";
import {createPlan} from "../../src/plan.mjs";
import {workerBundle} from "../bundle.mjs";
import {recoveryOperator} from "../recovery-operator.mjs";
import {holdKey,readyKey,servingEpoch} from "../recovery-gate.mjs";
import {rehearsalStore} from "../relationships-drill.mjs";
import {relationshipInventory} from "../relationships-inventory.mjs";
import {relationshipUpgrade} from "../relationships-operator.mjs";
import {fleet} from "../release-fixture.mjs";
import {stampBuild} from "../release-fingerprint.mjs";
import {checksum,decompose,fileKey} from "../storage.mjs";

const owner="owner@learnrudi.com";
const withdrawn="withdrawn@learnrudi.com";
const slug="w-"+"a".repeat(64);
const planPath="/workspace/plans/"+slug;
const statusPath="/workspace/relationships/capabilities";
const encode=value=>new TextEncoder().encode(value);
const fingerprint=code=>/var release = "([a-f0-9]{20})";/.exec(code)?.[1];

async function seedFile(store,project,client,email){
  const plan=createPlan("Synthetic rehearsal","2027-01");
  const contents=encode("Independent synthetic attachment for "+client);
  plan.library={folders:[],items:[{id:"rehearsal",title:"Readback",filename:"rehearsal.txt",data:btoa(new TextDecoder().decode(contents))}]};
  const {document,files}=await decompose(plan,project);
  if(client==="rudi-online"){
    store.query("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'r1',?,1)",[project,client,document]);
    store.query("INSERT INTO members VALUES (?,?,'owner',1),(?,?,'viewer',1)",[project,owner,project,email]);
  }else store.query("UPDATE projects SET document=? WHERE slug=?",[document,project]);
  for(const [key,data] of files)store.objects.set(key,data);
  const digest=await checksum(contents),key=fileKey(project,digest);
  assert.equal(await checksum(store.objects.get(key)),digest);
  return {contents,digest,key};
}

function upgrade(store){
  return (digest,resolve=store.resolve)=>relationshipUpgrade(store.registration,resolve,digest);
}

async function interrupted(store){
  const run=upgrade(store);
  const preview=await run();
  assert.equal(preview.reason,"missing");
  assert.deepEqual(preview.pending.map(step=>step.id),[1,2]);
  assert.equal(store.query("SELECT count(*) AS n FROM sqlite_schema WHERE name GLOB 'relationship_*'")[0].n,0);
  await assert.rejects(run(preview.digest,worker=>{
    if(store.query("SELECT name FROM sqlite_schema WHERE name='relationship_migrations'").length)
      throw Error("Synthetic interruption at the first committed checkpoint");
    return store.resolve(worker);
  }),/first committed checkpoint/);
  const pending=await run();
  assert.equal(pending.version,1);
  assert.equal(pending.enabled,false);
  assert.deepEqual(pending.pending.map(step=>step.id),[2]);
  await assert.rejects(run(preview.digest),/Review/);
  return pending;
}

async function activeRequests(t,deployment,store){
  const dir=await mkdtemp(join(tmpdir(),"relationships-rehearsal-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const request=await requests(t,deployment),handlers=new Map();
  async function load(digest,code){
    const path=join(dir,digest+".mjs");
    await writeFile(path,code);
    return (await import(pathToFileURL(path).href)).default;
  }
  return async (expected,path,email)=>{
    // Take the traffic snapshot before yielding. A fault probe initiated on
    // the candidate may finish after the release operator moves traffic back.
    const {version,code}=deployment,config=structuredClone(deployment.config);
    assert.equal(version,expected.version);
    const digest=await checksum(encode(code));
    assert.equal(digest,expected.digest);
    if(expected.config)assert.deepEqual(config,expected.config);
    if(!handlers.has(digest))handlers.set(digest,load(digest,code));
    return request(await handlers.get(digest),store.bindings(config),path,email);
  };
}

async function requests(t,deployment){
  const {issuer}=deployment.access;
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"rehearsal",alg:"RS256"};
  t.mock.method(globalThis,"fetch",async url=>{
    assert.equal(String(url),issuer+"/cdn-cgi/access/certs");
    return Response.json({keys:[jwk]});
  });
  const tokens=new Map(await Promise.all([owner,withdrawn].map(async email=>[email,
    await new SignJWT({sub:email,email,type:"app"}).setIssuer(issuer).setAudience("workspace")
      .setIssuedAt().setExpirationTime("10m").setProtectedHeader({alg:"RS256",kid:"rehearsal"}).sign(privateKey)])));
  return (worker,env,path,email=owner)=>worker.fetch(new Request("https://"+deployment.target.host+path,
    {headers:{"Cf-Access-Jwt-Assertion":tokens.get(email)}}),env);
}

async function releaseDrill(t,{base,run,api,writes},store){
  const source=await workerBundle(),release=fingerprint(source);
  assert.match(release,/^[a-f0-9]{20}$/);
  // Distinct, compatible fixture builds. Keep the production diagnostic hash
  // calculation for the prior source as well as for the exact candidate bytes.
  const priorSource=stampBuild(source.replace(`var release = "${release}";`,
    'var release = "__WORKSPACE_BUILD_DIGEST__";')+"\n// Known-good rehearsal build.\n");
  const request=await activeRequests(t,base,store);
  const candidateSha256=await checksum(encode(source)),priorSha256=await checksum(encode(priorSource));
  const events=[];
  t.mock.method(console,"error",event=>events.push(event));

  assert.equal((await run(false,priorSource,true))[0].status,"planned");
  assert.deepEqual(writes,[]);
  assert.equal((await run(true,priorSource,true))[0].status,"published");
  assert.equal(base.code,priorSource);
  const priorVersion=base.version,priorConfig=structuredClone(base.config),priorReceipt=base.store.read();
  const priorReleaseSha256=await checksum(encode(JSON.stringify(priorConfig)+priorSource));
  assert.equal(priorReceipt.resources.releaseVersion,priorVersion);
  assert.equal(priorReceipt.resources.build,priorReleaseSha256);
  const priorFetch=(path,email)=>request({version:priorVersion,digest:priorSha256,config:priorConfig},path,email);
  const expectedStatus={schemaReady:true,enabled:false,opportunitiesEnabled:false};
  const priorStatus=await priorFetch(statusPath);
  assert.equal(priorStatus.status,200);
  assert.deepEqual(await priorStatus.json(),expectedStatus);
  assert.equal((await priorFetch(planPath,withdrawn)).status,200);

  const count=writes.length;
  assert.equal((await run(false,source,true))[0].status,"planned");
  assert.equal(writes.length,count);
  let candidateProbe,candidateVersion;
  base.onSwitch=()=>{
    if(base.version===priorVersion)return;
    candidateVersion=base.version;
    assert.equal(base.code,source);
    base.config.bindings.find(binding=>binding.name==="FILES").bucket_name="unregistered-synthetic-files";
    candidateProbe=request({version:candidateVersion,digest:candidateSha256},statusPath);
  };
  await assert.rejects(run(true,source,true),error=>/Previous Worker confirmed/.test(error.message)&&/binding/i.test(error.message));
  assert.notEqual(candidateVersion,priorVersion);
  assert.equal(base.version,priorVersion);
  const activeBytes=await api("/workers/scripts/"+base.target.worker,{binary:true});
  assert.equal(await checksum(activeBytes),priorSha256);
  assert.equal(base.code,priorSource);
  assert.equal(base.versions.get(candidateVersion).code,source);
  assert.deepEqual(base.config,priorConfig);
  assert.deepEqual(base.store.read(),priorReceipt);
  const failed=await candidateProbe;
  assert.equal(failed.status,503);
  const reference=failed.headers.get("X-Workspace-Reference");
  assert.match(reference,/^[a-f0-9]{32}$/);
  assert.match(await failed.text(),new RegExp(reference));
  assert.equal(events.length,1);
  assert.deepEqual(Object.keys(events[0]).sort(),["durationMs","event","kind","reference","release","route","service","status","time"]);
  assert.equal(events[0].reference,reference);
  assert.equal(events[0].release,release);
  assert.equal(events[0].service,"workspace");
  assert.equal(events[0].status,503);
  const restoredStatus=await priorFetch(statusPath);
  assert.equal(restoredStatus.status,200);
  assert.deepEqual(await restoredStatus.json(),expectedStatus);
  assert.notEqual(fingerprint(priorSource),release);

  return {priorFetch,evidence:{reference,candidateVersion,priorVersion,candidateFingerprint:release,
    candidateSha256,priorFingerprint:fingerprint(priorSource),priorSha256,priorReleaseSha256}};
}

async function recoveryDrill(store,priorFetch,file){
  let retained;
  const {registration,query,FILES,objects,recovery}=store;
  const proof={revision:"r1",damagedRevision:"damaged-r2"};
  const revision=()=>query("SELECT revision FROM projects WHERE slug=?",[slug])[0].revision;
  const permission=()=>query("SELECT enabled FROM members WHERE project=? AND email=?",[slug,withdrawn])[0].enabled;
  const operator=recoveryOperator({account:registration.account,api:store.api},registration,{
    drain:async()=>{
      await assert.rejects(servingEpoch(FILES),/Recovery incomplete/);
      assert.equal((await priorFetch(statusPath)).status,503);
      return true;
    },
    retain:async receipt=>{retained=structuredClone(receipt)}
  });
  const boundary=await relationshipInventory(query);
  const point=await operator.capture();
  assert.match(point.hash,/^[a-f0-9]{64}$/);
  assert.equal(await checksum(objects.get("recovery/v1/files/"+file.digest)),file.digest);

  query("UPDATE members SET enabled=0 WHERE project=? AND email=?",[slug,withdrawn]);
  query("UPDATE projects SET revision='damaged-r2',edited_by='fixture',edited_at='now' WHERE slug=?",[slug]);
  objects.delete(file.key);
  assert.equal(revision(),proof.damagedRevision);
  assert.equal(await FILES.get(file.key),null);
  assert.equal((await priorFetch(planPath,withdrawn)).status,403);

  recovery.beforeRestore=async()=>{
    assert.ok(retained?.hash);
    assert.equal(await (await FILES.get(holdKey)).text(),retained.id);
    await assert.rejects(servingEpoch(FILES),/Recovery incomplete/);
  };
  recovery.afterRestore=async()=>{
    assert.equal(revision(),proof.revision);
    assert.equal(permission(),1);
    assert.equal((await priorFetch(statusPath)).status,503);
  };

  const start=performance.now();
  const report=await operator.restorePoint(point);
  assert.deepEqual(report,{files:1,bytes:file.contents.length,repaired:1,denied:1});
  assert.equal(recovery.restores,1);
  assert.equal(await servingEpoch(FILES),retained.id);
  assert.equal(await (await FILES.get(readyKey)).text(),retained.id);
  assert.equal(revision(),proof.revision);
  assert.equal(permission(),0);
  assert.deepEqual(await relationshipInventory(query),boundary);
  const downloaded=await priorFetch(planPath+"/files/rehearsal");
  assert.equal(downloaded.status,200);
  assert.equal(await checksum(await downloaded.arrayBuffer()),file.digest);
  assert.equal(await checksum(objects.get(file.key)),file.digest);
  assert.equal((await priorFetch(planPath,withdrawn)).status,403);
  assert.equal((await priorFetch(statusPath)).status,200);
  return {...proof,...report,verifiedRecoveryMs:Math.round((performance.now()-start)*10)/10,
    fileSha256:file.digest,checkpointSha256:point.hash,recoveryRunId:retained.id,recoveryReceiptSha256:retained.hash};
}

async function legacyInventory(store){
  const {rows,contents,files}=await store.inventory();
  return {schema:rows.filter(row=>!row.name.startsWith("relationship_")),
    rows:contents.filter(([name])=>!name.startsWith("relationship_")),
    files:files.filter(([key])=>key.startsWith("projects/"))};
}

function captureLegacy(store){
  return recoveryOperator({account:store.registration.account,api:store.api},store.registration,
    {drain:async()=>false,retain:async()=>assert.fail("Legacy capture cannot restore")}).capture();
}

test("second operator rehearses interrupted schema upgrade, observed failed release and verified paired restore",async t=>{
  t.mock.method(console,"log",()=>{});
  const fleetState=fleet(t),{base,one,two}=fleetState;
  const target=rehearsalStore(base,"rudi");
  const peer=rehearsalStore(one,crypto.randomUUID());
  peer.query(`CREATE TABLE client_workspace_identity (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), client TEXT NOT NULL UNIQUE, organization TEXT NOT NULL UNIQUE)`);
  peer.query("INSERT INTO client_workspace_identity VALUES(1,?,?)",[peer.registration.client,peer.registration.organization]);
  const [file]=await Promise.all([seedFile(target,slug,"rudi-online",withdrawn),seedFile(peer,one.target.slug,one.target.client)]);
  const legacy=await legacyInventory(target);
  const legacyPoint=await captureLegacy(target);
  const earlier=await interrupted(peer);
  const unchanged=await peer.inventory();
  const pending=await interrupted(target);
  const complete=await upgrade(target)(pending.digest);
  assert.equal(complete.ready,true);
  assert.equal(complete.version,2);
  assert.equal(complete.enabled,false);
  assert.equal(complete.opportunities,false);
  assert.deepEqual(complete.applied.slice(0,1),pending.applied);
  assert.deepEqual(await legacyInventory(target),legacy);
  assert.notEqual(target.registration.uuid,peer.registration.uuid);
  assert.notEqual(target.registration.bucket,peer.registration.bucket);

  const release=await releaseDrill(t,fleetState,target);
  const recovery=await recoveryDrill(target,release.priorFetch,file);
  assert.notEqual(legacyPoint.hash,recovery.checkpointSha256);
  assert.deepEqual(await peer.inventory(),unchanged);
  assert.equal(await servingEpoch(peer.FILES),null);
  assert.equal(two.staged,0);
  const peerSnapshotSha256=await checksum(encode(JSON.stringify(unchanged)));
  t.diagnostic(JSON.stringify({organization:target.registration.organization,worker:target.registration.worker,
    databaseAlias:target.alias,databaseUuid:target.registration.uuid,bucket:target.registration.bucket,
    schema:complete.version,peerOrganization:peer.registration.organization,peerSchema:earlier.version,peerSnapshotSha256,peerUnchanged:true,
    legacyCheckpointSha256:legacyPoint.hash,legacyInventorySha256:await checksum(encode(JSON.stringify(legacy))),
    ...release.evidence,...recovery}));
});
