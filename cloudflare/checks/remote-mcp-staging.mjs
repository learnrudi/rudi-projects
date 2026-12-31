import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {checkApp,inventory,label,oauth,target} from "../remote-mcp/staging.mjs";
import {baseStorage} from "../remote-mcp/owner-deploy.mjs";
import {discovery} from "../remote-mcp/publish.mjs";

const domain=target.host;
const base="https://"+domain,issuer="https://example.cloudflareaccess.com";
const app={domain,id:"stage",aud:"isolated",type:"self_hosted",name:label,
  policies:[{id:"one"}],app_launcher_visible:false,oauth_configuration:oauth};

test("staging refuses extra policies, hosts and OAuth redirect destinations",()=>{
  checkApp(app,"one");
  for(const fields of [{policies:[]},{policies:[{id:"one"},{id:"other"}]},
    {self_hosted_domains:["other.example"]},{app_launcher_visible:true},
    {oauth_configuration:{...oauth,dynamic_client_registration:{...oauth.dynamic_client_registration,
      allowed_uris:["https://untrusted.example/"]}}},{oauth_configuration:{enabled:false}}])
    assert.throws(()=>checkApp({...app,...fields},"one"));
});

test("staging plan only reads configuration, checks the owner and refuses conflicting host coverage",async()=>{
  const email="owner@example.org";
  const data={
    "/zones?account.id=id&name=learnrudi.com":[{name:"learnrudi.com",status:"active",account:{id:"id"},id:"zone"}],
    "/access/organizations":{auth_domain:"example.cloudflareaccess.com"},
    "/access/policies/one":{name:"RUDI Workspace — Owner",decision:"allow",include:[{email:{email}}]},
    "/access/apps?per_page=100":[],"/workers/domains":[],"/workers/scripts":[],"/zones/zone/workers/routes":[]
  };
  const api=async (path,options)=>{assert.equal(options,undefined);assert.ok(Object.hasOwn(data,path));return data[path]};
  const account={account:"id",email,api};
  assert.equal((await inventory(account,"one")).app,null);
  await assert.rejects(inventory({...account,email:"other@example.org"},"one"),/owner/);
  data["/zones/zone/workers/routes"]=[{pattern:"*.learnrudi.com/*"}];
  await assert.rejects(inventory(account,"one"),/route/);
});

test("verify the exact Access challenge without following redirects to untrusted origins",async()=>{
  const path=base+"/.well-known/cloudflare-access-protected-resource/mcp";
  const server={issuer,authorization_endpoint:issuer+"/authorize",token_endpoint:issuer+"/token",
    registration_endpoint:issuer+"/registration",code_challenge_methods_supported:["S256"]};
  let metadata=path;
  const request=async (url,options)=>{
    assert.equal(options.redirect,"manual");
    if(String(url)===base+"/mcp")return new Response(null,{status:401,
      headers:{"www-authenticate":'Bearer resource_metadata="'+metadata+'"'}});
    if(String(url)===path)return Response.json({resource:base+"/mcp",authorization_servers:[issuer]});
    assert.equal(String(url),issuer+"/.well-known/oauth-authorization-server");
    return Response.json(server);
  };
  await discovery(issuer,request);
  server.token_endpoint="https://other.example/token";
  await assert.rejects(discovery(issuer,request),/incomplete/);
  metadata="https://other.example/metadata";
  await assert.rejects(discovery(issuer,request),/challenge/);
});

test("owner plan checks live bindings and schema with no project reads or mutations",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for(const name of ["schema","activity","agent-activity"])
    db.exec(readFileSync(new URL("../"+name+".sql",import.meta.url),"utf8"));
  const email="person@example.org";
  const receipt={workspaceApp:"workspace",live:true,db:"db",bucketCreated:true};
  const bindings=[{type:"d1",name:"DB",id:"db"},{type:"r2_bucket",name:"FILES",bucket_name:"rudi-projects-files"},
    ...Object.entries({WORKSPACE_OWNER:email,WORKSPACE_AUD:"workspace-aud",CLIENT:"rudi",ACCESS_ISSUER:issuer,
      WORKSPACE_DOMAIN:"learnrudi.com",TASK_MANAGER:"1"}).map(([name,text])=>({type:"plain_text",name,text}))];
  const api=async (path,options)=>{
    if(path==="/d1/database/db/query"){
      assert.equal(options.method,"POST");
      if(options.body.sql.startsWith("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name IN ")){
        assert.match(options.body.sql,/ IN \([?,]+\)$/);
        return [{success:true,results:db.prepare(options.body.sql).all(...options.body.params)}];
      }
      assert.match(options.body.sql,/^SELECT name FROM sqlite_schema WHERE type='table' AND name IN \([?,]+\)$/);
      return [{success:true,results:options.body.params.map(name=>({name}))}];
    }
    assert.equal(options,undefined);
    if(path==="/access/apps/workspace")return {aud:"workspace-aud"};
    if(path==="/workers/scripts/rudi-projects/deployments?per_page=100")
      return {deployments:[{versions:[{version_id:"live"}]}]};
    assert.equal(path,"/workers/scripts/rudi-projects/versions/live");
    return {id:"live",resources:{script:{etag:"current"},bindings}};
  };
  const verified=await baseStorage({api,email},issuer,receipt);
  assert.deepEqual(verified.storage,bindings.slice(0,2));
  db.exec("DROP TRIGGER agent_filed");
  await assert.rejects(baseStorage({api,email},issuer,receipt),/Unexpected activity schema/);
  await assert.rejects(baseStorage({api,email:"different@example.org"},issuer,receipt),/Binding mismatch/);
  await assert.rejects(baseStorage({api,email},issuer,{...receipt,db:"other"}),/Binding mismatch/);
});
