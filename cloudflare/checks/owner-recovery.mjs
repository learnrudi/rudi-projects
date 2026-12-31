import test from "node:test";
import assert from "node:assert/strict";
import {hash} from "../stage-candidate.mjs";
import {bindingFingerprint} from "../retained-release.mjs";
import {bundleMcp} from "../remote-mcp/bundle.mjs";
import {ownerProof,ownerRecovery} from "../remote-mcp/owner-recovery.mjs";
import {releaseOwner,reviewedBuild} from "../remote-mcp/owner-release.mjs";
import {sameAccess,sameAccessOwner} from "../remote-mcp/owner-same-access.mjs";

const target={worker:"rudi-workspace-mcp-owner",host:"workspace-mcp.learnrudi.com"};
const root="/workers/scripts/"+target.worker;
const source=await bundleMcp("owner");
const next=crypto.randomUUID();
const code={old:"retained version\n",[next]:source};
const pins={identity:hash("fixture"),original:"initial",candidate:reviewedBuild,
  baseline:{id:"old",tag:"tag1",number:25,digest:hash(code.old)}};
const staged={id:next,tag:"tag2",number:26,digest:reviewedBuild};
const bindings=[{name:"DB",type:"d1",id:"one"},{name:"PORTAL_DB",type:"d1",id:"two"},
  {name:"ACCESS_ISSUER",type:"plain_text",text:"https://example.test"},
  {name:"MCP_PORTAL_WRITER",type:"plain_text",text:"approved"}];
const flags={enabled:false,previews_enabled:false};
const deployment=(id,key)=>({id,versions:[{version_id:key,percentage:100}]});

function fixture(){
  const state={deployments:[deployment("initial","old")],items:[staged,pins.baseline],
    writes:[],versions:{},content:{},worker:{id:"fixture",name:target.worker},checks:0};
  for(const {id,number,tag,digest} of state.items){
    const rows=[...bindings,{name:"MCP_BUILD",type:"plain_text",text:digest}];
    state.versions[id]={id,number,resources:{script:{etag:tag},bindings:rows,script_runtime:{compatibility_date:"2026-08-01"}}};
    state.content[id]={id,number,bindings:structuredClone(rows),main_module:"worker.mjs",compatibility_date:"2026-08-01",
      modules:[{name:"worker.mjs",content_type:"application/javascript+module",content_base64:Buffer.from(code[id]).toString("base64")}]};
  }
  const catalog=bytes=>Buffer.from('--fixture\r\nContent-Disposition: form-data; name="worker.mjs"\r\n\r\n'+bytes+'\r\n--fixture--\r\n');
  state.catalog=catalog(source);
  state.fresh=()=>{
    state.items=[pins.baseline];
    state.catalog=catalog(code.old);
  };
  state.live=()=>state.deployments[0].versions[0].version_id;
  state.api=async(path,{method="GET",body}={})=>{
    if(method!=="GET"){
      state.writes.push(path);
      assert.equal(method,"POST");
      if(path===root+"/versions"){
        assert.deepEqual(state.items,[pins.baseline]);
        assert.equal(await body.get("worker.mjs").text(),source);
        assert.equal(JSON.parse(body.get("metadata")).bindings.at(-1).text,reviewedBuild);
        state.items=[staged,pins.baseline];
        state.catalog=catalog(source);
        if(state.lost)throw Error("lost upload response");
        return {id:state.wrongId??next};
      }
      assert.equal(path,root+"/deployments");
      assert.equal(body.versions[0].percentage,100);
      const record=deployment(crypto.randomUUID(),body.versions[0].version_id);
      state.deployments.unshift(record);
      const receipt=structuredClone(record);
      state.changed?.();
      return state.receipt?state.receipt(receipt):receipt;
    }
    if(path===root)return state.catalog;
    if(path===root+"/subdomain")return flags;
    if(path===root+"/deployments?per_page=100"){
      state.trafficRead?.();
      return {deployments:structuredClone(state.deployments)};
    }
    if(path===root+"/versions?per_page=100")return {items:state.items};
    if(path==="/workers/workers/"+target.worker)return state.worker;
    if(path.startsWith("/workers/workers/fixture/versions/"))return state.content[path.split("/").at(-1).split("?")[0]];
    if(path.startsWith(root+"/versions/"))return state.versions[path.split("/").at(-1)];
    assert.fail("unexpected endpoint");
  };
  return state;
}

function run(state,mode="update",resumeId){
  const recovery=ownerRecovery(async()=>{
    state.checks++;
    state.interrupt?.();
    return ownerProof(state.api,target,pins,(b,d)=>sameAccess(b,d,bindingFingerprint(bindings)));
  },resumeId);
  return releaseOwner({operator:{api:state.api},target,bindings,baseline:pins.baseline,recovery,
    mode:"--"+mode+"-mcp-owner",recheck:recovery.verify},async()=>{
    state.probe?.();
    if(state.fail&&state.live()===next)throw Error("postflight");
  });
}

test("fresh update uploads once, verifies the new version, restores v25 and cannot replay",async()=>{
  const s=fixture();
  s.fresh();
  await run(s,"plan");
  await assert.rejects(run(s,"verify"),/not active/);
  await assert.rejects(run(s,"update",next),/proof/);
  assert.deepEqual(s.writes,[]);
  await run(s);
  assert.equal(s.live(),next);
  await run(s);
  await run(s,"verify");
  assert.deepEqual(s.writes,[root+"/versions",root+"/deployments"]);
  await run(s,"rollback");
  assert.equal(s.live(),"old");
  await run(s,"plan");
  await assert.rejects(run(s),/proof/);
  await assert.rejects(run(s,"update",next),/proof/);
  assert.deepEqual(s.writes,[root+"/versions",root+"/deployments",root+"/deployments"]);
});

test("lost upload response requires the exact approved ID and does not restage",async()=>{
  const s=fixture();
  s.fresh();
  s.lost=true;
  await assert.rejects(run(s),/lost upload/);
  await run(s,"plan");
  await assert.rejects(run(s),/Inactive Owner upload/);
  await assert.rejects(run(s,"update",crypto.randomUUID()),/proof/);
  assert.equal(s.live(),"old");
  assert.deepEqual(s.writes,[root+"/versions"]);
  await run(s,"update",next);
  assert.equal(s.live(),next);
  assert.deepEqual(s.writes,[root+"/versions",root+"/deployments"]);
});

test("staging response ID must match the independently verified upload",async()=>{
  const s=fixture();
  s.fresh();
  s.wrongId=crypto.randomUUID();
  s.versions[s.wrongId]={...s.versions[next],id:s.wrongId};
  await assert.rejects(run(s),/proof/);
  assert.equal(s.live(),"old");
  assert.deepEqual(s.writes,[root+"/versions"]);
});

test("wrong identity, history, bytes, metadata, bindings or intervening upload cannot be adopted",async()=>{
  for(const change of [s=>s.worker.id="other",s=>s.deployments[0].id="other",
    s=>s.deployments[0].versions[0].percentage=50,s=>s.items=[{id:"third"},...s.items],
    s=>s.catalog=Buffer.from("wrong"),s=>s.versions.old.resources.script.etag="other",
    s=>s.versions[next].resources.bindings.push({name:"EXTRA"}),s=>s.content.old.bindings.pop(),
    s=>s.versions[next].resources.script.etag={},s=>s.versions[next].resources.script.etag="",
    s=>s.content[next].id="wrong",s=>s.content[next].number=27,s=>s.content.old.compatibility_date="2026-01-01",
    s=>s.content.old.modules[0].content_base64+="!",s=>s.content[next].modules[0].content_base64="YQ==",
    s=>s.content[next].modules.push({}),s=>s.content.old.modules[0].name="other",
    s=>s.content[next].modules[0].content_type="text/plain",s=>s.content[next].main_module="other",
    s=>s.interrupt=()=>{if(s.checks===2)throw Error("policy drift")},
    s=>s.interrupt=()=>{if(s.checks===3)s.versions[next].resources.script.etag="other"}]){
    const s=fixture();
    change(s);
    await assert.rejects(run(s,"update",next));
    assert.deepEqual(s.writes,[]);
  }
});

test("a completed intervening rollback cannot be replayed even with identical live bytes",async()=>{
  const s=fixture();
  s.interrupt=()=>{
    if(s.checks===6)s.deployments.unshift(deployment("rollback","old"),deployment("promotion",next));
  };
  await assert.rejects(run(s,"update",next),/Could not confirm our promotion/);
  assert.deepEqual(s.writes,[]);
});

test("postflight failure verifies both versions again before and after automatic rollback",async()=>{
  const s=fixture();
  s.fail=true;
  await assert.rejects(run(s,"update",next),/Previous Worker confirmed/);
  assert.equal(s.live(),"old");
  assert.equal(s.checks,10);
  assert.deepEqual(s.writes,[root+"/deployments",root+"/deployments"]);
});

test("automatic recovery stops on drift and never overwrites a third-party deployment",async()=>{
  for(const change of [s=>s.content.old.bindings.pop(),
    s=>s.deployments.unshift(deployment("intervening","other")),
    s=>s.content.old.modules[0].content_base64="YQ=="]){
    const s=fixture();
    s.changed=()=>change(s);
    await assert.rejects(run(s,"update",next),/confirm recovery/);
    assert.deepEqual(s.writes,[root+"/deployments"]);
  }
});

test("manual rollback validates retained bytes and refuses a changed deployment",async()=>{
  for(const change of [s=>s.content.old.modules[0].content_base64="YQ==",
    s=>s.deployments.unshift(deployment("other",next))]){
    const s=fixture();
    s.deployments.unshift(deployment("promoted",next));
    s.interrupt=()=>{if(s.checks===2)change(s)};
    await assert.rejects(run(s,"rollback"),/proof/);
    assert.deepEqual(s.writes,[]);
  }
});

test("resume is explicit, requires one version ID and cannot piggyback on another mode",async()=>{
  let checks=0;
  const recheck=async()=>{checks++};
  for(const [mode,resumeId] of [["resume"],["resume",""],["resume","x".repeat(36)],["resume",next+" "+next],
    ["update",next],["rollback",next],["unknown"]]){
    await assert.rejects(sameAccessOwner({mode:"--"+mode+"-maintenance-owner",resumeId,recheck}),/Recheck the retained/);
  }
  assert.equal(checks,0);
});

test("changed Worker identity, upload or deployment during a single proof stops promotion",async()=>{
  for(const change of [s=>s.worker.id="other",s=>s.items.unshift({...staged,id:crypto.randomUUID()}),
    s=>s.deployments.unshift(deployment("new",next))]){
    const s=fixture(),read=s.api;
    s.api=async(path,options)=>{
      const result=await read(path,options);
      if(path===root)change(s);
      return result;
    };
    await assert.rejects(run(s,"update",next),/proof/);
    assert.deepEqual(s.writes,[]);
  }
});

test("a change after automatic rollback cannot be reported as confirmed recovery",async()=>{
  const s=fixture();
  s.fail=true;
  s.changed=()=>{if(s.live()==="old")s.content.old.modules[0].content_base64="YQ=="};
  await assert.rejects(run(s,"update",next),/confirm recovery/);
  assert.deepEqual(s.writes,[root+"/deployments",root+"/deployments"]);
});

for(const mode of ["automatic","manual"]){
  const rollback=(s,change)=>{
    if(mode==="manual")s.deployments.unshift(deployment("promoted",next));
    else s.fail=true;
    let changed=false;
    const once=()=>{
      if(!changed&&s.writes.length&&s.live()==="old"){
        changed=true;
        change(s);
      }
    };
    return {once,async verify(){
      const attempt=mode==="manual"?run(s,"rollback"):run(s,"update",next);
      await assert.rejects(attempt,mode==="manual"?/proof|unchanged writer access/:/confirm recovery/);
      assert.ok(changed);
      assert.deepEqual(s.writes,Array(mode==="manual"?1:2).fill(root+"/deployments"));
    }};
  };

  test(mode+" rollback requires the complete promotion and return history",async()=>{
    for(const change of [s=>s.deployments=[deployment("initial","old")],
      s=>s.deployments[1].id="different-promotion"]){
      const s=fixture(),attempt=rollback(s,change);
      s.changed=attempt.once;
      await attempt.verify();
    }
  });

  test(mode+" rollback rechecks traffic and both versions after the final sign-in probe",async()=>{
    for(const change of [s=>s.deployments.unshift(deployment("intervening",next)),
      s=>s.deployments[0].id="different-return",s=>s.deployments=[deployment("initial","old")],
      s=>s.content.old.modules[0].content_base64="YQ==",s=>s.content[next].bindings.pop()]){
      const s=fixture(),attempt=rollback(s,change);
      s.probe=attempt.once;
      await attempt.verify();
    }
  });
}

// Inject the race on the last traffic read before the write. A version-only
// check cannot distinguish the new deployment from the expected one.
test("the last promotion read rejects a completed round trip and never compensates another operator",async()=>{
  for(const returned of [true,false]){
    const s=fixture();
    let probes=0,reads=0;
    s.probe=()=>{
      if(++probes===2)s.trafficRead=()=>{
        if(++reads!==5)return;
        s.deployments.unshift(deployment("concurrent",next));
        if(returned)s.deployments.unshift(deployment("returned","old"));
      };
    };
    await assert.rejects(run(s,"update",next));
    assert.ok(reads>=5);
    assert.deepEqual(s.writes,[]);
    assert.equal(s.live(),returned?"old":next);
  }
});

test("automatic recovery requires our own matching deployment receipt",async()=>{
  for(const receipt of [()=>{throw Error("lost deployment response")},()=>({}),
    r=>({...r,id:crypto.randomUUID()}),r=>({...r,versions:[{version_id:"old",percentage:100}]})]){
    const s=fixture();
    s.fail=true;
    s.receipt=receipt;
    await assert.rejects(run(s,"update",next),/confirm|inspect/i);
    assert.deepEqual(s.writes,[root+"/deployments"]);
    assert.equal(s.live(),next);
  }
});

test("manual and automatic rollback reject a new deployment of the same build on the final read",async()=>{
  for(const manual of [true,false]){
    const s=fixture();
    if(manual)s.deployments.unshift(deployment("promoted",next));
    else s.fail=true;
    let reads=0;
    s.probe=()=>{
      if(s.live()===next)s.trafficRead=()=>{
        if(++reads===(manual?6:4))s.deployments[0].id="different";
      };
    };
    await assert.rejects(manual?run(s,"rollback"):run(s,"update",next));
    assert.equal(s.deployments[0].id,"different");
    assert.deepEqual(s.writes,manual?[]:[root+"/deployments"]);
  }
});

for(const resume of [false,true]){
  test((resume?"resume":"fresh upload")+" cannot report success for a different deployment of the same build",async()=>{
    for(const at of [3,4])for(const change of [
      s=>s.deployments.unshift(deployment("other",next)),s=>s.deployments[0].id="other"]){
      const s=fixture();
      if(!resume)s.fresh();
      let reads=0;
      s.probe=()=>{
        if(s.live()===next)s.trafficRead=()=>{
          // After two post-discovery reads, change the deployment on
          // either read of the final receipt check.
          if(++reads===at)change(s);
        };
      };
      await assert.rejects(run(s,"update",resume?next:undefined),/confirm recovery/);
      assert.equal(s.deployments[0].id,"other");
      assert.deepEqual(s.writes,resume?[root+"/deployments"]:[root+"/versions",root+"/deployments"]);
    }
  });
}
