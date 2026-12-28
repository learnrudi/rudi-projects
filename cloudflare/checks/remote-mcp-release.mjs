import assert from "node:assert/strict";
import test from "node:test";
import {prior,previousBuild,reviewedBuild,releaseOwner} from "../remote-mcp/owner-release.mjs";

function simulated(){
  const target={worker:"rudi-workspace-mcp-owner",host:"workspace-mcp.learnrudi.com"};
  const root="/workers/scripts/"+target.worker;
  const bindings=[{name:"ACCESS_ISSUER",type:"plain_text",text:"https://test.example"}];
  const versions=new Map();
  const add=(id,fields)=>versions.set(id,{id,resources:{script:{etag:"tag-"+id},bindings:fields,
    script_runtime:{compatibility_date:"2026-08-01"}}});
  add(prior,[...bindings,{name:"MCP_BUILD",type:"plain_text",text:previousBuild}]);
  const state={live:prior,versions,writes:[],source:"",checks:0};
  async function api(path,{method="GET",body,binary}={}){
    assert.ok(path.startsWith(root));
    if(method==="POST"){
      state.writes.push(path.slice(root.length));
      if(path===root+"/versions"){
        const config=JSON.parse(body.get("metadata"));
        assert.equal(config.bindings.at(-1).text,reviewedBuild);
        state.source=await body.get("worker.mjs").text();
        add("candidate",config.bindings);
        return {id:"candidate"};
      }
      assert.equal(path,root+"/deployments");
      assert.equal(body.versions[0].percentage,100);
      state.live=body.versions[0].version_id;
      return {};
    }
    assert.equal(method,"GET");
    if(binary&&path===root)return Buffer.from(state.source);
    if(path===root+"/subdomain")return {enabled:false,previews_enabled:false};
    if(path===root+"/deployments?per_page=100")return {deployments:[{versions:[{version_id:state.live,percentage:100}]}]};
    assert.ok(path.startsWith(root+"/versions/"));
    return versions.get(path.split("/").at(-1));
  }
  state.run=(mode="update")=>releaseOwner({operator:{api},target,bindings,additions:state.additions,prepare:state.prepare,restore:state.restore,mode:"--"+mode+"-mcp-owner",
    recheck:async()=>{state.checks++;state.onCheck?.()}},async()=>{state.onProbe?.()});
  return state;
}

test("owner update plans read-only, promotes once and can restore the retained version",async()=>{
  const state=simulated();
  await state.run("plan");
  assert.deepEqual(state.writes,[]);
  await state.run();
  assert.equal(state.live,"candidate");
  await state.run();
  assert.deepEqual(state.writes,["/versions","/deployments"]);
  await state.run("rollback");
  assert.equal(state.live,prior);
  assert.deepEqual(state.writes,["/versions","/deployments","/deployments"]);
});

test("owner update rejects altered bindings, changed traffic and policy drift",async()=>{
  const wrong=simulated();
  wrong.versions.get(prior).resources.bindings.push({name:"extra"});
  await assert.rejects(wrong.run(),/bindings/);
  assert.deepEqual(wrong.writes,[]);
  const race=simulated();
  race.onProbe=()=>{if(race.checks===2)race.live="other"};
  await assert.rejects(race.run(),/recovery/);
  assert.deepEqual(race.writes,["/versions"]);
  const drift=simulated();
  drift.onCheck=()=>{if(drift.checks===2)throw Error("changed policy")};
  await assert.rejects(drift.run(),/policy/);
  assert.equal(drift.live,prior);
  assert.deepEqual(drift.writes,["/versions"]);
});

test("owner update automatically restores only its own failed candidate",async()=>{
  const failed=simulated();
  failed.onProbe=()=>{if(failed.live==="candidate")throw Error("challenge failed")};
  await assert.rejects(failed.run(),/Previous Worker confirmed/);
  assert.equal(failed.live,prior);
  assert.deepEqual(failed.writes,["/versions","/deployments","/deployments"]);
  const changed=simulated();
  changed.onProbe=()=>{if(changed.live==="candidate"){changed.live="other";throw Error("changed")}};
  await assert.rejects(changed.run(),/recovery/);
  assert.equal(changed.live,"other");
  assert.deepEqual(changed.writes,["/versions","/deployments"]);
});

test("identity migration runs after baseline validation and rollback drops new bindings only",async()=>{
  const state=simulated();
  const events=[];
  state.additions=[{type:"plain_text",name:"MCP_ALTERNATE",text:"second@example.org"}];
  state.prepare=async()=>{assert.ok(state.checks>0);events.push("prepare")};
  state.restore=async()=>{assert.equal(state.live,"candidate");events.push("restore")};
  await state.run("plan");
  assert.deepEqual(events,[]);
  await state.run();
  assert.equal(state.versions.get("candidate").resources.bindings[1].name,"MCP_ALTERNATE");
  await state.run("verify");
  await state.run("rollback");
  assert.deepEqual(events,["prepare","restore"]);
  assert.equal(state.live,prior);
});
