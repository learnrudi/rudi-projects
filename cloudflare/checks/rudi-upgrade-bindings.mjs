import assert from "node:assert/strict";
import {test} from "node:test";
import {pilot} from "../account.mjs";
import {bindingSession,supervisedRudiUpgrade} from "../rudi-upgrade-bindings.mjs";
import {signature} from "../client-access.mjs";

function fixture(){
  const target={...pilot,organization:"rudi",account:"sample",uuid:crypto.randomUUID(),deployment:signature("review")};
  const events=[];
  const provider={
    account:target.account,
    async authorize(request){
      events.push("approved");
      return request.uuid===target.uuid&&request.bucket===target.bucket&&request.deployment===target.deployment;
    },
    auth:async()=>({accountId:target.account,apiToken:"synthetic"}),
    async startRemoteProxySession(bindings,{auth}){
      events.push("session");
      assert.equal((await auth()).accountId,target.account);
      assert.deepEqual(bindings,{DB:{type:"d1",database_id:target.uuid,remote:true},
        FILES:{type:"r2_bucket",bucket_name:target.bucket,remote:true}});
      return {remoteProxyConnectionString:new URL("http://127.0.0.1:8888/"),dispose:()=>events.push("release")};
    }
  };
  function runtime(config){
    const [worker]=config.workers;
    assert.equal(worker.config.env.DB.dev.remote,true);
    assert.equal(worker.config.env.FILES.dev.remote,true);
    assert.equal(worker.config.env.DB.id,target.uuid);
    assert.equal(worker.config.env.FILES.name,target.bucket);
    return {
      getD1Database:async name=>{events.push(name);return {withSession(){}}},
      getR2Bucket:async name=>{events.push(name);return {get(){}}},
      dispose:async()=>{events.push("close")}
    };
  }
  return {provider,target,runtime,events};
}

test("explicit binding approval pins just the registered remote pair and disposes both handles",async()=>{
  const {provider,target,runtime,events}=fixture();
  const pair=await bindingSession(target,provider,runtime);
  await pair.close();
  assert.deepEqual(events,["approved","session","DB","FILES","close","release"]);
});

test("a wrong deployment or unapproved proxy fails before opening a session",async()=>{
  const {provider,target,runtime,events}=fixture();
  await assert.rejects(bindingSession({...target,client:"other"},provider,runtime),/not approved/);
  await assert.rejects(bindingSession({...target,uuid:crypto.randomUUID()},provider,runtime),/not approved/);
  assert.deepEqual(events,["approved"]);
  await assert.rejects(supervisedRudiUpgrade({}, {action:"activate"}),/reviewed/);
  await assert.rejects(supervisedRudiUpgrade({}, {action:"apply"}),/reviewed/);
});

test("no local fallback or transport disclosure on invalid proxy or account",async()=>{
  const {provider,target,runtime,events}=fixture();
  const start=provider.startRemoteProxySession;
  provider.startRemoteProxySession=async(...args)=>({...await start(...args),remoteProxyConnectionString:undefined});
  await assert.rejects(bindingSession(target,provider,runtime),/Could not open/);
  assert.deepEqual(events,["approved","session","release"]);
  provider.auth=async()=>({accountId:"wrong"});
  await assert.rejects(bindingSession(target,provider,runtime),/Could not open/);
  assert.deepEqual(events.slice(3),["approved","session"]);
});

test("failure to open R2 closes both runtime and session",async()=>{
  const {provider,target,runtime,events}=fixture();
  const broken=config=>({...runtime(config),getR2Bucket:async()=>{throw Error("private provider detail")}});
  await assert.rejects(bindingSession(target,provider,broken),{message:"Could not open the registered binding pair"});
  assert.deepEqual(events,["approved","session","DB","close","release"]);
});

test("an authorization or cleanup error cannot echo private transport details",async()=>{
  const {provider,target,runtime,events}=fixture();
  const stop=async()=>{throw Error("private transport detail")};
  await assert.rejects(bindingSession(target,{...provider,authorize:stop},runtime),{message:"Remote binding session not approved"});
  const pair=await bindingSession(target,provider,opts=>({...runtime(opts),dispose:stop}));
  await assert.rejects(pair.close(),{message:"Binding cleanup unverified. Keep the writer hold."});
  assert.equal(events.at(-1),"release");
});
