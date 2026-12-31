import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {accessCounts,accessReport} from "../access-inventory.mjs";
import {checkAccessRequest} from "../account.mjs";
import {serviceActions,serviceMode} from "../release-credentials.mjs";

test("the macOS profile and the release wrapper agree on every non-interactive action",()=>{
  const profile=readFileSync(new URL("../ReleaseProfile.swift",import.meta.url),"utf8");
  assert.ok(profile.includes('static let checkout = "RUDI/products/operator-tools/rudi-workspace-dev"'));
  assert.deepEqual(profile.match(/--[a-z-]+/g).sort(),[...serviceActions].sort());
  for(const action of serviceActions){
    assert.equal(serviceMode(action,true,true),action);
    assert.equal(serviceMode(action,false,true),null);
    assert.equal(serviceMode(action,true,false),null);
  }
  for(const action of ["--launch","--serve","--test-rudi","--setup-workspace","--setup-portal-guests",
    "--setup-guest-access","--setup-file-sharing","--publish-base --launch","--unknown"])
    assert.equal(serviceMode(action,true,true),null);
  assert.equal(serviceMode("--enable-release-service",false,true),"--access-inventory");
  assert.throws(()=>serviceMode("--enable-release-service",false,false));
});

test("service requests may only read Access while keeping the existing Wrangler release path",()=>{
  for(const path of ["/access/apps","/access/policies/123","/access/organizations","/access/identity_providers"]){
    assert.doesNotThrow(()=>checkAccessRequest(path,"GET",true));
    for(const method of ["PUT","PATCH","POST","DELETE"]){
      assert.throws(()=>checkAccessRequest(path,method,true),/interactive/);
      assert.doesNotThrow(()=>checkAccessRequest(path,method,false));
    }
  }
  assert.doesNotThrow(()=>checkAccessRequest("/workers/scripts/example/versions","POST",true));
});

test("inventory matches registered applications and counts distinct attached policies without listing identities",()=>{
  const make=(domain,id)=>({domain,id,aud:"aud-"+id,type:"self_hosted",policies:[{id:"common",email:"private@example.org"}]});
  const apps=[make("base.example.org","base"),make("base.example.org/workspace","work"),
    make("partner.example.org","view"),make("partner.example.org/projects","editor"),make("elsewhere.example.org","other")];
  const entries=[{host:"base.example.org",routes:[{suffix:"",app:"base"},{suffix:"/workspace",app:"work"}]},
    {host:"partner.example.org",routes:[{suffix:"",aud:"aud-view"},{suffix:"/projects",app:"editor",aud:"aud-editor"}]}];
  const result=accessCounts(apps,entries);
  assert.deepEqual(result,{accountApps:5,projectApps:4,attachedPolicies:1,
    groups:[{host:"base.example.org",apps:2},{host:"partner.example.org",apps:2}]});
  assert.throws(()=>accessCounts(apps.slice(0,3),entries));
  assert.throws(()=>accessCounts([...apps,apps[1]],entries));
  for(const patch of [{aud:"wrong"},{id:"other"},{policies:[]},{policies:[{}]},{type:"other"}])
    assert.throws(()=>accessCounts([...apps.slice(0,3),{...apps[3],...patch}],entries));
});

test("read policies from registered app details and reject a changed listing",async()=>{
  const app={id:"one",domain:"base.example.org"};
  const entries=[{host:app.domain,routes:[{suffix:"",app:app.id}]}];
  const details={...app,type:"self_hosted",policies:[{id:"owner"}]};
  const api=async path=>{
    if(path==="/access/apps?per_page=100")return [app,{domain:"other.example.org",id:"two"}];
    assert.equal(path,"/access/apps/one");
    return details;
  };
  assert.equal((await accessReport(api,entries)).attachedPolicies,1);
  details.id="another";
  await assert.rejects(accessReport(api,entries),/changed/);
});
