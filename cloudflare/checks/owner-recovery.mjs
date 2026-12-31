import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {hash} from "../stage-candidate.mjs";
import {bindingFingerprint} from "../retained-release.mjs";
import {bundleMcp} from "../remote-mcp/bundle.mjs";
import {ownerProof,stagedOwner,rollbackSafe} from "../remote-mcp/owner-recovery.mjs";
import {releaseOwner,reviewedBuild} from "../remote-mcp/owner-release.mjs";
import {sameAccess} from "../remote-mcp/owner-same-access.mjs";

const target={worker:"rudi-workspace-mcp-owner",host:"workspace-mcp.learnrudi.com"};
const root="/workers/scripts/"+target.worker;
const source=await bundleMcp("owner"),code={"old":"original\n","new":source};
const pins={identity:hash("fixture"),original:"initial",
  baseline:{id:"old",tag:"tag1",number:1,digest:hash(code.old)},
  staged:{id:"new",tag:"tag2",number:2,digest:reviewedBuild}};
const bindings=[{name:"DB",type:"d1",id:"one"},{name:"PORTAL_DB",type:"d1",id:"two"},
  {name:"ACCESS_ISSUER",type:"plain_text",text:"https://example.test"},
  {name:"MCP_PORTAL_WRITER",type:"plain_text",text:"approved"}];
const flags={enabled:false,previews_enabled:false};
const deployment=(id,key)=>({id,versions:[{version_id:key,percentage:100}]});

function fixture(){
  const state={deployments:[deployment("initial","old")],items:[pins.staged,pins.baseline],
    writes:[],versions:{},content:{},worker:{id:"fixture",name:target.worker},checks:0,restored:0};
  for(const {id,number,tag,digest} of state.items){
    const rows=[...bindings,{name:"MCP_BUILD",type:"plain_text",text:digest}];
    state.versions[id]={id,number,resources:{script:{etag:tag},bindings:rows,script_runtime:{compatibility_date:"2026-08-01"}}};
    state.content[id]={id,number,bindings:structuredClone(rows),main_module:"worker.mjs",compatibility_date:"2026-08-01",
      modules:[{name:"worker.mjs",content_type:"application/javascript+module",content_base64:Buffer.from(code[id]).toString("base64")}]};
  }
  state.catalog=Buffer.from('--fixture\r\nContent-Disposition: form-data; name="worker.mjs"\r\n\r\n'+source+'\r\n--fixture--\r\n');
  state.live=()=>state.deployments[0].versions[0].version_id;
  state.api=async(path,{method="GET",body}={})=>{
    if(method!=="GET"){
      state.writes.push(path);
      assert.equal(method,"POST");
      assert.equal(path,root+"/deployments");
      assert.equal(body.versions[0].percentage,100);
      state.deployments.unshift(deployment("d"+state.writes.length,body.versions[0].version_id));
      return {};
    }
    if(path===root)return state.catalog;
    if(path===root+"/subdomain")return flags;
    if(path===root+"/deployments?per_page=100")return {deployments:structuredClone(state.deployments)};
    if(path===root+"/versions?per_page=100")return {items:state.items};
    if(path==="/workers/workers/"+target.worker)return state.worker;
    if(path.startsWith("/workers/workers/fixture/versions/"))return state.content[path.split("/").at(-1).split("?")[0]];
    if(path.startsWith(root+"/versions/"))return state.versions[path.split("/").at(-1)];
    assert.fail("unexpected endpoint");
  };
  return state;
}

function run(state,mode="update"){
  const proof=()=>ownerProof(state.api,target,pins,(b,d)=>sameAccess(b,d,bindingFingerprint(bindings)));
  const recovery={resume:config=>stagedOwner(proof,config,pins),beforeRollback:async()=>{
    assert.equal((await proof()).live,"new");
    if(state.unsafe)throw Error("new planning fields");
    state.restored++;
  }};
  return releaseOwner({operator:{api:state.api},target,bindings,baseline:pins.baseline,recovery,
    mode:"--"+mode+"-mcp-owner",recheck:async()=>{
      state.checks++;
      state.interrupt?.();
      await proof();
    }},async()=>{if(state.fail&&state.live()==="new")throw Error("postflight")});
}

test("inactive upload is newer than traffic. Plan, resume once, verify, and recover without uploads",async()=>{
  const s=fixture();
  await run(s,"plan");
  await assert.rejects(run(s,"verify"),/not active/);
  assert.deepEqual(s.writes,[]);
  await run(s);
  assert.equal(s.live(),"new");
  await run(s);
  await run(s,"verify");
  assert.deepEqual(s.writes,[root+"/deployments"]);
  s.unsafe=true;
  await assert.rejects(run(s,"rollback"),/planning/);
  assert.equal(s.live(),"new");
  s.unsafe=false;
  await run(s,"rollback");
  assert.equal(s.live(),"old");
  assert.equal(s.restored,1);
  await assert.rejects(run(s),/proof/);
  assert.deepEqual(s.writes,[root+"/deployments",root+"/deployments"]);
});

test("wrong identity, history, bytes, metadata, bindings or intervening upload cannot be adopted",async()=>{
  for(const change of [s=>s.worker.id="other",s=>s.deployments[0].id="other",
    s=>s.deployments[0].versions[0].percentage=50,s=>s.items=[{id:"third"},...s.items],
    s=>s.catalog=Buffer.from("wrong"),s=>s.versions.old.resources.script.etag="other",
    s=>s.versions.new.resources.bindings.push({name:"EXTRA"}),s=>s.content.old.bindings.pop(),
    s=>s.content.new.id="wrong",s=>s.content.new.number=3,s=>s.content.old.compatibility_date="2026-01-01",
    s=>s.content.old.modules[0].content_base64+="!",s=>s.content.new.modules[0].content_base64="YQ==",
    s=>s.content.new.modules.push({}),s=>s.content.old.modules[0].name="other",
    s=>s.content.new.modules[0].content_type="text/plain",s=>s.content.new.main_module="other",
    s=>s.interrupt=()=>{if(s.checks===2)throw Error("policy drift")} ]){
    const s=fixture();
    change(s);
    await assert.rejects(run(s));
    assert.deepEqual(s.writes,[]);
  }
});

test("a completed intervening rollback cannot be replayed even with identical live bytes",async()=>{
  const s=fixture();
  s.interrupt=()=>{
    if(s.checks===2)s.deployments.unshift(deployment("rollback","old"),deployment("promotion","new"));
  };
  await assert.rejects(run(s),/proof/);
  assert.deepEqual(s.writes,[]);
});

test("postflight failure restores only a safe version and rechecks after rollback",async()=>{
  for(const unsafe of [true,false]){
    const s=fixture();
    s.fail=true;
    s.unsafe=unsafe;
    await assert.rejects(run(s),unsafe?/confirm recovery/:/Previous Worker confirmed/);
    assert.equal(s.live(),unsafe?"new":"old");
    assert.equal(s.restored,unsafe?0:1);
    assert.equal(s.checks,unsafe?3:4);
  }
});

test("rollback checks both stores without returning documents and rejects missing evidence",async()=>{
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("CREATE TABLE projects (document TEXT)");
    const insert=db.prepare("INSERT INTO projects VALUES(?)");
    const api=async(path,{body})=>{
      assert.match(body.sql,/^SELECT EXISTS/);
      const results=db.prepare(body.sql).all();
      assert.deepEqual(Object.keys(results[0]),["safe"]);
      return [{success:true,results:path.includes("/two/")?results:[{safe:1}]}];
    };
    await assert.rejects(rollbackSafe(api,bindings),/proof/);
    insert.run(JSON.stringify({tasks:[{id:"one"}]}));
    await rollbackSafe(api,bindings);
    await assert.rejects(rollbackSafe(api,bindings.slice(1)),/proof/);
    await assert.rejects(rollbackSafe(async()=>[{success:true,results:[]}],bindings),/proof/);
    for(const plan of [{},{tasks:[3]},{tasks:[{priority:"High"}]},{tasks:[{retired:{}}]},
      {tasks:[{retirementHistory:[]}]}]){
      db.exec("DELETE FROM projects");
      insert.run(JSON.stringify(plan));
      await assert.rejects(rollbackSafe(api,bindings),/proof/);
    }
  }finally{db.close()}
});
