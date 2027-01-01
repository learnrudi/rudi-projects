import test from "node:test";
import assert from "node:assert/strict";
import {hash} from "../stage-candidate.mjs";
import {bindingFingerprint,retainedSources} from "../retained-release.mjs";
import {sameAccess} from "../remote-mcp/owner-same-access.mjs";
import {readRetainedPair,retainedWeb} from "../health-retained.mjs";
import {healthModules} from "../health-package.mjs";

const part=(name,data)=>'--test\r\nContent-Disposition: form-data; name="'+name+'"\r\n\r\n'+data+'\r\n';
const web=part("worker.mjs","base\n"),producer=part("health-web.mjs","producer");
const end="--test--\r\n";
test("read-only retained modules require exact payloads, names and complete framing",()=>{
  const pair={"worker.mjs":hash("base\n"),"health-web.mjs":hash("producer")};
  assert.deepEqual(retainedSources(producer+web+end,pair),{"worker.mjs":"base\n","health-web.mjs":"producer"});
  assert.deepEqual(retainedSources(web+end,{"worker.mjs":pair["worker.mjs"]}),{"worker.mjs":"base\n"});
  for(const raw of [web+web+end,web+end,web+producer+web+end,producer+web+end+"x",
    producer+web.replace("base\n","base")+end,web+producer+end.slice(0,-3),
    web+producer.replace("form-data;",'form-data; name="duplicate"\r\nContent-Disposition: form-data;')+end])
    assert.throws(()=>retainedSources(raw,pair),/retained Worker/);
});

test("same-access Owner versions may differ only by their pinned build",()=>{
  const db={type:"d1",name:"DB",id:"fixture"};
  const writer={name:"MCP_PORTAL_WRITER",type:"plain_text",text:"approved"};
  const build={name:"MCP_BUILD",type:"plain_text",text:"original"};
  const expected=bindingFingerprint([db,writer]);
  sameAccess([writer,db,build],"original",expected);
  sameAccess([db,{...build,text:"reviewed"},writer],"reviewed",expected);
  for(const fields of [[db,writer],[writer,db,build,build],[db,build],[db,writer,{...build,text:"other"}],
    [{...db,id:"other"},writer,build],[db,{...writer,text:"other"},build],[db,writer,build,{...db,name:"EXTRA"}]])
    assert.throws(()=>sameAccess(fields,"original",expected),/unchanged writer/);
});

test("retained monitoring refuses a changed candidate, recipient, schedule or live target",async()=>{
  const candidate=await healthModules();
  const reviewed="0130a9081c1f6fe179900eeb55b04f3de3b578f5c3c6a17e17e316d43aa1499e";
  const recipient="fixture@learnrudi.com",exerciseId="0".repeat(32);
  const state={exerciseId,verifiedPair:hash(JSON.stringify([exerciseId,hash(recipient)])),scheduled:true,mode:"deliver"};
  let requests=0;
  const api=async(path,options)=>{
    assert.equal(options,undefined);
    assert.equal(path,"/workers/scripts/rudi-projects/deployments?per_page=100");
    requests++;
    return {deployments:[{id:crypto.randomUUID(),versions:[{version_id:crypto.randomUUID(),percentage:100}]}]};
  };
  const receipt={live:true,workspaceActive:true,releaseVersion:"97729a16-69d1-462a-ba47-22f98cae80fc",
    workerTag:"tag",webMonitor:{release:"506a436cc641b3697467",
      base:"f0bde3d05a25031a1e5fcc0da4420d1ca3997d7ea47f6e55d36873d57cff968f",
      producer:"6daff4ccb93010fb9b49b90181dd1d51f257c0e5f67da1336f71b26c81ba899a"}};
  const check=(s,m,r,b=receipt)=>assert.rejects(retainedWeb(api,b,s,m,r),/unavailable/);
  for(const key of ["base","producer","monitor","release"])await check(state,{...candidate,[key]:"changed"},recipient);
  await check(state,candidate,"other@learnrudi.com");
  await check({...state,scheduled:false},candidate,recipient);
  await check({...state,mode:"exercise"},candidate,recipient);
  await check({...state,verifiedPair:null},candidate,recipient);
  await check(state,candidate,recipient,{...receipt,releaseVersion:crypto.randomUUID()});
  // Reject the superseded #176 version even if paired with the current digests.
  await check(state,candidate,recipient,{...receipt,releaseVersion:"304abd98-a109-4853-a847-3493383c6356"});
  for(const key of ["base","producer","release"])
    await check(state,candidate,recipient,{...receipt,webMonitor:{...receipt.webMonitor,[key]:"changed"}});
  assert.equal(requests,0);
  // Only this release may reach the live-version check. Later builds must stop locally.
  await check(state,candidate,recipient);
  await check({...state,mode:"capture"},candidate,recipient);
  assert.equal(requests,hash(candidate.base)===reviewed?2:0);
});

function retainedFixture(){
  const old={base:hash("base\n"),producer:hash("producer"),version:crypto.randomUUID(),release:"fixture"};
  const next={base:hash("new"),producer:hash("new producer")};
  const bindings=[{name:"HEALTH_VERSION",type:"version_metadata"}];
  old.bindings=bindingFingerprint(bindings);
  const base={live:true,workspaceActive:true,releaseVersion:old.version,workerTag:"tag",webMonitor:{...old}};
  const record={id:old.version,number:17,resources:{script:{etag:"tag"},bindings,
    script_runtime:{compatibility_date:"2026-08-01"}}};
  const file=(name,text)=>({name,content_type:"application/javascript+module",content_base64:Buffer.from(text).toString("base64")});
  const version={id:old.version,number:17,main_module:"health-web.mjs",compatibility_date:"2026-08-01",
    bindings:structuredClone(bindings),modules:[file("health-web.mjs","producer"),file("worker.mjs","base\n")]};
  const host="rudi-projects",root="/workers/scripts/"+host,identity="a".repeat(32);
  const active={id:crypto.randomUUID(),versions:[{version_id:old.version,percentage:100}]};
  const s={record,version,active,items:[{id:old.version,number:17}],bytes:web+producer+end,reads:0};
  s.stage=()=>{
    s.staged={...structuredClone(record),id:crypto.randomUUID(),number:18};
    s.items.unshift({id:s.staged.id,number:18});
    s.bytes=part("worker.mjs","new")+part("health-web.mjs","new producer")+end;
  };
  const api=async(path,options)=>{
    if(path===root){
      assert.deepEqual(options,{binary:true});
      s.interrupt?.();
      return Buffer.from(s.bytes);
    }
    assert.equal(options,undefined);
    if(path===root+"/deployments?per_page=100")return {deployments:[structuredClone(active)]};
    if(path===root+"/versions?per_page=100")return {items:structuredClone(s.items)};
    if(path===root+"/versions/"+old.version)return structuredClone(record);
    if(s.staged&&path===root+"/versions/"+s.staged.id)return structuredClone(s.staged);
    if(path==="/workers/workers/"+host)return {id:identity,name:host};
    if(path==="/workers/workers/"+identity+"/versions/"+old.version+"?include=modules"){
      s.reads++;
      return structuredClone(version);
    }
    assert.fail("Unexpected provider request");
  };
  s.read=()=>readRetainedPair(api,base,old,next);
  return s;
}

test("retained capture and return verify the active pair even when the catalog serves the staged upload",async()=>{
  const f=retainedFixture();
  const before=await f.read();
  assert.equal(before.base,"base\n");
  assert.equal(before.producer,"producer");
  f.stage();
  const after=await f.read();
  assert.equal(f.reads,1);
  assert.deepEqual(after,{...before,retained:after.retained});
  assert.notEqual(after.retained,before.retained);
  assert.deepEqual(await f.read(),after);
  f.active.id=crypto.randomUUID();
  assert.notEqual((await f.read()).retained,after.retained);
});

test("retained verification stops on unknown uploads, bad bytes, changed bindings or traffic",async()=>{
  for(const change of [
    f=>f.items[0].number++,f=>f.items[1].id=crypto.randomUUID(),f=>f.bytes=web+producer+end,
    f=>f.staged.resources.bindings.pop(),f=>f.staged.number--,
    f=>f.record.resources.script.etag="wrong",f=>f.record.resources.bindings.pop(),
    f=>f.active.versions[0].percentage=50,f=>f.active.versions.push(f.active.versions[0]),
    f=>f.version.id=crypto.randomUUID(),f=>f.version.number++,f=>f.version.main_module="worker.mjs",
    f=>f.version.bindings.pop(),f=>f.version.modules.push({}),f=>f.version.modules[1].content_base64="YQ==",
    f=>f.version.modules[0].content_base64+="!",f=>f.version.modules[0].name="worker.mjs",
    f=>f.interrupt=()=>{f.active.id=crypto.randomUUID()},f=>f.interrupt=()=>{f.items[0].id=crypto.randomUUID()}
  ]){
    const f=retainedFixture();
    f.stage();
    change(f);
    await assert.rejects(f.read(),/unavailable|Unexpected retained Worker modules/);
  }
});
