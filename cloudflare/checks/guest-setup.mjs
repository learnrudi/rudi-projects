import test from "node:test";
import assert from "node:assert/strict";
import {pilot} from "../account.mjs";
import {registerGuests} from "../setup-guests.mjs";

function scenario(){
  const issuer="https://example.cloudflareaccess.com";
  const ctx={providers:[{id:"pin",type:"onetimepin"}],apps:[{domain:pilot.host}],policies:[],writes:[],data:{}};
  const store={read:()=>structuredClone(ctx.data),write:value=>{ctx.data=structuredClone(value)}};
  async function api(path,{method="GET",body}={}){
    if(method==="POST"){
      ctx.writes.push(path);
      if(path==="/access/policies"){
        const rule={...body,id:"rule"};
        ctx.policies.push(rule);
        return rule;
      }
      if(path==="/access/apps"){
        if(ctx.interrupt)throw Error("Interrupted before creation");
        const site={...body,id:"site",aud:"guests"};
        ctx.apps.push(site);
        return site;
      }
    }
    if(path==="/access/apps?per_page=100")return ctx.apps;
    if(path==="/access/policies?per_page=100")return ctx.policies;
    if(path==="/access/policies/rule")return ctx.policies[0];
    if(path==="/access/apps/site")return ctx.apps.at(-1);
    if(path==="/access/identity_providers")return ctx.providers;
    throw Error("Unexpected operation "+path);
  }
  const probe=async url=>{
    assert.ok(url.startsWith("https://"+pilot.host+"/shared/"));
    return Response.redirect(issuer+"/cdn-cgi/access/login/"+pilot.host+"?kid="+(ctx.login??"guests"),302);
  };
  ctx.run=()=>registerGuests(api,store,issuer,["original","workspace"],probe);
  return ctx;
}

test("one-time setup pins an email-only path, checks it again and leaves all other apps alone",async()=>{
  const ctx=scenario();
  await ctx.run();
  assert.deepEqual(ctx.data.sharedAccess,{app:"site",policy:"rule",audience:"guests"});
  assert.equal(ctx.apps.at(-1).domain,pilot.host+"/shared");
  assert.deepEqual(ctx.apps.at(-1).allowed_idps,["pin"]);
  assert.deepEqual(ctx.policies[0].include,[{login_method:{id:"pin"}}]);
  await ctx.run();
  assert.deepEqual(ctx.writes,["/access/policies","/access/apps"]);
  ctx.login="original";
  await assert.rejects(ctx.run(),/redirect not verified/);
  ctx.policies[0].decision="bypass";
  await assert.rejects(ctx.run(),/guest email/);
  assert.equal(ctx.writes.length,2);
});

test("guest setup resumes a recorded policy, rejects collisions and never edits an identity provider",async()=>{
  for(const change of [
    c=>c.apps.push({domain:pilot.host+"/shared"}),
    c=>c.policies.push({name:"RUDI Projects shared guests"}),
    c=>c.providers.pop(),
    c=>c.providers.push({type:"onetimepin",id:"duplicate"})
  ]){
    const c=scenario();
    change(c);
    await assert.rejects(c.run());
    assert.deepEqual(c.writes,[]);
  }
  const ctx=scenario();
  ctx.interrupt=true;
  await assert.rejects(ctx.run(),/Interrupted/);
  assert.equal(ctx.data.guestSetupPolicy,"rule");
  ctx.interrupt=false;
  await ctx.run();
  assert.equal(ctx.policies.length,1);
  assert.ok(ctx.data.sharedAccess);
});
