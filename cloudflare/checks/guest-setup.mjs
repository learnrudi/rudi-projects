import test from "node:test";
import assert from "node:assert/strict";
import {pilot} from "../account.mjs";
import {registerGuests} from "../setup-guests.mjs";

import {selectPortal} from "../portal-guests.mjs";
import {portalSite} from "../portal-store.mjs";
import {portalMetadata} from "../reviewed-release.mjs";
import {inviteFrom} from "../invite-sender.mjs";
import {signature} from "../client-access.mjs";

function scenario(portal){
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
  const host=portal?.target.host??pilot.host;
  ctx.probes=[];
  const probe=async url=>{
    ctx.probes.push(url);
    assert.ok(url.startsWith("https://"+host+"/shared/"));
    return Response.redirect(issuer+"/cdn-cgi/access/login/"+host+"?kid="+(ctx.login??"guests"),302);
  };
  ctx.run=()=>registerGuests(api,store,issuer,["original","workspace"],probe,portal);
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

test("the portal guest application uses its own hostname, project and reviewed file challenges",async()=>{
  const portal={target:{host:"studio.learnrudi.com",slug:"launch",client:"studio"},pdf:{"/launch/guide.pdf":"doc"}};
  const ctx=scenario(portal);
  await ctx.run();
  assert.equal(ctx.apps.at(-1).domain,"studio.learnrudi.com/shared");
  assert(ctx.probes.includes("https://studio.learnrudi.com/shared/"));
  assert(ctx.probes.includes("https://studio.learnrudi.com/shared/launch/guide.pdf"));
  assert(ctx.probes.includes("https://studio.learnrudi.com/shared/launch/"));
  const other=scenario(portal);
  other.data.sharedAccess={app:"site",policy:"rule",audience:"original"};
  await assert.rejects(other.run(),/separate guest audience/);
  ctx.apps.at(-1).domain=pilot.host+"/shared";
  await assert.rejects(ctx.run(),/Unexpected guest/);
  assert.equal(ctx.writes.length,2);
});

test("portal enrollment pins a specific client, host, sender, guest audience and rollback configuration",()=>{
  const target={host:"studio.learnrudi.com",client:"studio",slug:"launch",bucket:"bucket"};
  const portal={target,digest:"approved",pdf:{}};
  const resources={live:true,key:"key",viewerAud:"viewer",editorAud:"owner",db:"db",issuer:"issuer",
    portalContract:signature(portal),portalRelease:{deployed:"old",build:"old"}};
  const data={portal,resources};
  assert.equal(selectPortal(target,["studio"],data),target);
  for(const patch of [{client:"rudi"},{host:pilot.host},{slug:"other"}])
    assert.throws(()=>selectPortal({...target,...patch},["studio"],data));
  const store={read:()=>structuredClone(data),write:value=>Object.assign(data,value)};
  const original=portalSite(store,data,"source");
  const prior=portalMetadata(resources,"owner@example.org",target,portal.digest);
  assert(!prior.bindings.some(b=>b.name==="PORTAL_GUEST_AUD"||b.name==="PROJECT_INVITES"));
  data.sharedAccess={app:"app",policy:"policy",audience:"guest"};
  const site=portalSite(store,data,"source");
  assert.notEqual(site.build,original.build);
  const config=portalMetadata(resources,"owner@example.org",target,portal.digest,site.registration);
  assert.equal(config.bindings.find(b=>b.name==="PORTAL_GUEST_AUD").text,"guest");
  assert.deepEqual(config.bindings.find(b=>b.name==="PROJECT_INVITES").allowed_sender_addresses,[inviteFrom]);
  for(const audience of ["viewer","owner",""])
    assert.throws(()=>portalMetadata(resources,"owner@example.org",target,portal.digest,{audience}));
  site.save({build:site.build,workerTag:"tag",releaseVersion:"new"},"old");
  assert.equal(portalSite(store,data,"source").prior.guests,signature(data.sharedAccess));
  data.sharedAccess.app="different";
  assert.throws(()=>portalSite(store,data,"source"),/registration changed/);
});
