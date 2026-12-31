import test from "node:test";
import assert from "node:assert/strict";
import {hash} from "../stage-candidate.mjs";
import {bindingFingerprint,retainedSources} from "../retained-release.mjs";
import {sameAccess} from "../remote-mcp/owner-same-access.mjs";
import {retainedWeb} from "../health-retained.mjs";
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
  const recipient="fixture@learnrudi.com",exerciseId="0".repeat(32);
  const state={exerciseId,verifiedPair:hash(JSON.stringify([exerciseId,hash(recipient)])),scheduled:true,mode:"deliver"};
  let requests=0;
  const api=async(path,options)=>{
    assert.equal(options,undefined);
    requests++;
    return path.includes("deployments")?{deployments:[{versions:[{version_id:"unknown",percentage:100}]}]}:
      {id:"unknown",resources:{script:{etag:"fixture"},bindings:[]}};
  };
  const check=(s,m,r)=>assert.rejects(retainedWeb(api,{},s,m,r),/unavailable/);
  await check(state,{...candidate,producer:"changed"},recipient);
  await check(state,candidate,"other@learnrudi.com");
  await check({...state,scheduled:false},candidate,recipient);
  await check({...state,verifiedPair:null},candidate,recipient);
  assert.equal(requests,0);
  // The one-release bridge must expire once a later candidate replaces it.
  await check(state,candidate,recipient);
  assert.ok(requests===0||requests===2);
});
