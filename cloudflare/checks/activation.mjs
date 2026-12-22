import test from "node:test";
import assert from "node:assert/strict";
import {pilot} from "../account.mjs";
import {setupAccess,verifyPolicy} from "../access.mjs";
import {attach,release,livePilotVersion} from "../deploy.mjs";
import {inspect} from "../provision.mjs";

const email="owner@example.org";
const policy={id:"one",name:"RUDI Projects pilot owner",decision:"allow",include:[{email:{email}}]};
const app={id:"two",domain:pilot.host,type:"self_hosted",aud:"only-here",policies:[{id:policy.id}]};
const zone={id:"test-zone",name:pilot.zone,account:{id:"test"},status:"active"};
function receipt(state={}){
  return {state,save(data){Object.assign(state,data)}};
}

test("access failure never opens a route, broad policies are rejected",async()=>{
  const log=[];
  const api=async(path,opts)=>{
    log.push(path);
    if(opts?.method==="POST")throw Error("No permission");
    return [];
  };
  const saved=receipt();
  await assert.rejects(setupAccess({email,api},saved),/permission/);
  await assert.rejects(attach({api},saved,zone),/Access verification/);
  assert.deepEqual(log,["/access/policies?per_page=100","/access/policies"]);
  for(const input of [{decision:"bypass"},{include:[...policy.include,{everyone:{}}]},
    {include:[{email:{email:"other@example.org"}}]},{include:[{email:{email},everyone:{}}]}])
    assert.throws(()=>verifyPolicy({...policy,...input},email));
});

test("a checkpoint resumes without duplicating the app or owner policy",async()=>{
  let writes=0;
  const api=async(path,options)=>{
    if(options?.method==="POST"){
      writes++;
      if(path==="/access/policies"){
        assert.deepEqual(options.body.include,policy.include);
        return policy;
      }
      assert.equal(options.body.domain,pilot.host);
      assert.deepEqual(options.body.policies,[{id:"one",precedence:1}]);
      return app;
    }
    return {"/access/policies?per_page=100":[],"/access/policies/one":policy,"/access/apps/two":app,
      "/access/organizations":{auth_domain:"example.cloudflareaccess.com"},
      "/access/identity_providers":[{type:"onetimepin"}]}[path];
  };
  const saved=receipt();
  const access=await setupAccess({api,email},saved);
  assert.equal(access.audience,"only-here");
  assert.deepEqual(await setupAccess({api,email},saved),access);
  assert.equal(writes,2);
});

test("refuse a pre-existing database, DNS conflict or wrong login service",async()=>{
  const api=async path=>{
    if(path.startsWith("/zones?"))return [zone];
    if(path.startsWith("/d1/"))return [{name:pilot.database,uuid:"foreign"}];
    if(path==="/r2/buckets")return {buckets:[]};
    if(path.endsWith("replace_state=true"))return {conflicting:[pilot.host]};
    return [];
  };
  await assert.rejects(inspect({api,account:"test"},receipt()),/ownership/);
  const saved=receipt({configured:true,app:"two",policy:"one"});
  await assert.rejects(attach({api},saved,zone),/Unsafe hostname/);
  const access={issuer:"https://example.cloudflareaccess.com"};
  saved.save({domain:"three"});
  await assert.rejects(release({api,email},saved,access,async()=>Response.redirect("https://another.example.com/",302)),/redirect/);
  assert.equal(saved.state.live,undefined);
});

test("a verified redirect permits only the original owner and project to activate",async()=>{
  const saved=receipt({configured:true,domain:"three",app:"two",policy:"one",db:"db",initial:"seed"});
  const access={issuer:"https://example.cloudflareaccess.com"};
  let updates=0;
  const api=async(path,{body})=>{
    assert.equal(path,"/d1/database/db/query");
    if(body.sql.startsWith("UPDATE")){
      updates++;
      assert.deepEqual(body.params,[pilot.slug,pilot.client,"seed",email]);
    }
    return [{success:true,results:[{active:1}]}];
  };
  const signIn=async()=>Response.redirect(access.issuer+"/cdn-cgi/access/login/"+pilot.host,302);
  await release({api,email},saved,access,signIn);
  await release({api,email},saved,access,signIn);
  assert.equal(updates,1);
  assert.equal(saved.state.live,true);
});

test("deployment checks cover more than ten releases and reject split or partial results",async()=>{
  const deployments=Array.from({length:12},(_,i)=>({versions:[{version_id:"v"+(12-i)}]}));
  const api=async path=>{
    assert.equal(path,"/workers/scripts/rudi-projects/deployments?per_page=100");
    return {deployments};
  };
  assert.equal(await livePilotVersion(api),"v12");
  deployments[0].versions.push({version_id:"split"});
  await assert.rejects(livePilotVersion(api),/one live/);
  await assert.rejects(livePilotVersion(async()=>{throw Error("partial resource listing")}),/partial/);
});
