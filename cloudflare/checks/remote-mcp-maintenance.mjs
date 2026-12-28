import test from "node:test";
import assert from "node:assert/strict";
import {callback,ownerSession,sessionEvents} from "../remote-mcp/owner-maintenance.mjs";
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

test("the owner grant alone changes to two weeks, with dry run, readback and idempotent retry",async()=>{
  let app={...fixture(),session_duration:"8h",updated_at:"before"},calls=0;
  app.oauth_configuration.dynamic_client_registration.allowed_uris.push(codeCallback);
  const before=structuredClone(app);
  const inspect=async()=>({app});
  const api=async(path,{method,body})=>{
    assert.equal(path,"/access/apps/app");
    assert.equal(method,"PUT");
    assert.ok(!("id" in body||"aud" in body||"updated_at" in body));
    app={...app,...body,updated_at:"after"};
    calls++;
  };
  await ownerSession({api,inspect,app,apply:false});
  assert.equal(calls,0);
  await ownerSession({api,inspect,app,apply:true});
  await ownerSession({api,inspect,app,apply:true});
  assert.equal(calls,1);
  before.updated_at="after";
  before.oauth_configuration.grant.session_duration="336h";
  assert.deepEqual(app,before);
  assert.deepEqual(oauth.grant,{access_token_lifetime:"5m",session_duration:"8h"});
});

test("a foreign target, unexpected prior duration or concurrent change blocks the session write",async()=>{
  const app=fixture(),api=async()=>assert.fail("unexpected write");
  const run=other=>ownerSession({api,app:other,apply:true,inspect:async()=>({app:{...app,aud:"changed"}})});
  await assert.rejects(run({...app,domain:target.host}),/configuration/);
  await assert.rejects(run(app),/changed/);
  app.oauth_configuration.grant.session_duration="672h";
  await assert.rejects(run(app),/prior/);
  delete app.oauth_configuration.grant;
  await assert.rejects(run(app),/Unknown/);
});

test("session updates require independent verification of the exact result",async()=>{
  const app=fixture(),inspect=async()=>({app});
  await assert.rejects(ownerSession({api:async()=>{},app,inspect,apply:true}),/Recheck/);
});

test("owner diagnostics request only scoped event fields and reject unverified results",async()=>{
  const app=fixture();
  const api=async path=>{
    const url=new URL(path,"https://example.invalid");
    assert.equal(url.pathname,"/access/logs/access_requests");
    assert.equal(url.searchParams.get("app_uid"),app.id);
    assert.equal(url.searchParams.get("fields"),"app_uid,allowed,created_at,action");
    return [{app_uid:"different",allowed:true}];
  };
  await assert.rejects(sessionEvents(api,app),/verified owner/);
});
