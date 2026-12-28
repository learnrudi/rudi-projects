import assert from "node:assert/strict";
import test from "node:test";
import {attachIdentity,checkDedicated,checkPair,identityBindings,identitySchema} from "../remote-mcp/identity-policy.mjs";
import {readerBindings} from "../remote-mcp/reader-deploy.mjs";
import {identityFixture} from "../identity-fixture.mjs";

const pair={owner:"operator@example.org",alternate:"second@learnrudi.com"};
function mock(){
  const app={id:"owner",domain:"workspace-mcp.learnrudi.com",aud:"unique",policies:[{id:"shared",precedence:1}]};
  const state={pair,app,shared:"shared",live:app,writes:[]};
  state.inspect=async()=>({app:structuredClone(state.live)});
  state.api=async(path,{method,body}={})=>{
    if(method)state.writes.push([method,path]);
    if(path.endsWith("?per_page=100"))return state.rule?[state.rule]:[];
    if(path==="/access/policies"&&method==="POST")return state.rule={...body,id:"dedicated"};
    if(path==="/access/policies/dedicated")return state.rule;
    if(path==="/access/policies/dedicated/usage")return {apps:state.live.policies[0].id==="shared"?[]:[app]};
    if(path==="/access/apps/owner"&&method==="PUT")return state.live={...state.live,...body};
    assert.fail(path);
  };
  return state;
}
test("dedicated two-address policy never edits shared rules and restores the original reference",async()=>{
  const state=mock();
  await attachIdentity(state);
  assert.deepEqual(state.writes,[["POST","/access/policies"],["PUT","/access/apps/owner"]]);
  assert.equal(state.live.aud,state.app.aud);
  await checkDedicated(state.api,"dedicated",state.live,pair);
  await attachIdentity({...state,app:state.live,restore:true});
  assert.deepEqual(state.app,state.live);
  state.rule.include.push({everyone:{}});
  await assert.rejects(attachIdentity(state));
  assert.equal(state.writes.length,3);
});
test("reject changed application and unapproved sign-ins before replacing policy",async()=>{
  const state=mock();
  state.live={...state.app,aud:"changed"};
  await assert.rejects(attachIdentity(state),/changed/);
  assert.ok(!state.writes.some(([method])=>method==="PUT"));
  assert.equal(checkPair(pair,pair.owner),pair);
  for(const alternate of ["*","other@example.org","second@learnrudi.com,all","@learnrudi.com"]){
    assert.throws(()=>checkPair({...pair,alternate},pair.owner));
  }
  const [{text},generation]=await identityBindings(state.app,pair);
  assert.equal(text,pair.alternate);
  assert.notDeepEqual(generation,(await identityBindings(state.live,pair))[1]);
});
test("identity migration is additive and refuses drift",async t=>{
  const {peer}=await identityFixture(t);
  const api=async(path,{body:{sql}})=>{
    assert.equal(path,"/d1/database/sample/query");
    return [await peer.prepare(sql).all()];
  };
  assert.equal(await identitySchema(api,"sample"),false);
  assert.equal(await identitySchema(api,"sample",true),true);
  assert.equal(await identitySchema(api,"sample",true),true);
  await peer.prepare("ALTER TABLE mcp_identity_links ADD COLUMN drift TEXT").run();
  await assert.rejects(identitySchema(api,"sample",true),/schema/);
});
test("reader enrollment pins the distinct approved storage, primary owner and exact directory",()=>{
  const input={client:"demo",host:"demo.learnrudi.com",name:"Demo",slug:"sample"};
  const row={...input,id:crypto.randomUUID(),portfolio:0};
  const base={db:"base",email:pair.owner,issuer:"issuer",mcp:"mcp",audience:"base",workspace:"web"};
  const entry={reviewed:true,previous:"live",prior:{deployed:"live",digest:"digest"},digest:"digest",
    target:{...input,bucket:"reviewed"},operator:{email:pair.owner},
    receipt:{issuer:"issuer",db:"peer",editorAud:"owner",viewerAud:"viewer"}};
  const fields=readerBindings(input,base,entry,row);
  assert.equal(fields[0].id,"peer");
  assert.equal(JSON.parse(fields[2].text).id,row.id);
  for(const changes of [{change:true},{operator:{email:pair.alternate}},{receipt:{...entry.receipt,db:"base"}},
    {receipt:{...entry.receipt,editorAud:"mcp"}},{previous:"unknown"}])
    assert.throws(()=>readerBindings(input,base,{...entry,...changes},row));
  assert.throws(()=>readerBindings(input,base,entry,{...row,slug:"another"}));
});
