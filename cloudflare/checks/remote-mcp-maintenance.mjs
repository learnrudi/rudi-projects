import test from "node:test";
import assert from "node:assert/strict";
import {callback} from "../remote-mcp/owner-maintenance.mjs";
import {oauth,codeCallback,checkApp,target,label} from "../remote-mcp/staging.mjs";

const fixture=()=>({type:"self_hosted",domain:"workspace-mcp.learnrudi.com",id:"app",aud:"owner",
  app_launcher_visible:false,name:"RUDI Workspace MCP owner",policies:[{id:"policy",precedence:1}],
  oauth_configuration:structuredClone(oauth)});

test("only the owner can add one fixed Claude Code redirect, preserving all settings",async()=>{
  let app=fixture(),calls=0;
  const inspect=async()=>({app});
  const api=async(path,{method,body})=>{
    assert.equal(path,"/access/apps/app");
    assert.equal(method,"PUT");
    calls++;
    app={...app,...body,updated_at:"now"};
  };
  const run=apply=>callback({api,app,inspect,apply});
  await run(false);
  assert.equal(calls,0);
  await run(true);
  await run(true);
  assert.equal(calls,1);
  assert.deepEqual(app.oauth_configuration.dynamic_client_registration.allowed_uris,
    [...oauth.dynamic_client_registration.allowed_uris,"http://localhost:38297/callback"]);
  assert.throws(()=>checkApp({...app,domain:target.host,name:label},"policy"),/callback/);
});

test("owner callback rejects wildcard, another port, changed policy or unexpected drift",async()=>{
  const app=fixture(),inspect=async()=>({app});
  const api=async()=>assert.fail("unexpected update");
  const run=other=>callback({api,app:other,inspect,apply:true});
  for(const uri of ["http://localhost:*/callback","http://localhost:38298/callback",codeCallback+"?extra"]){
    const other=fixture();
    other.oauth_configuration.dynamic_client_registration.allowed_uris.push(uri);
    await assert.rejects(run(other),/callback/);
  }
  for(const key of ["allow_any_on_loopback","allow_any_on_localhost"]){
    const other=fixture();
    other.oauth_configuration.dynamic_client_registration[key]=true;
    await assert.rejects(run(other),/callback/);
  }
  await assert.rejects(run({...app,policies:[{id:"other"}]}),/changed/);
  await assert.rejects(callback({api:async()=>{},app,inspect,apply:true}),/Recheck/);
});
