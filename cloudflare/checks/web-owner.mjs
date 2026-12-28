import assert from "node:assert/strict";
import test from "node:test";
import {createPlan} from "../../src/plan.mjs";
import {fixture,origin,owner} from "../workspace-fixture.mjs";
import {portalFixture,guest} from "../portal-fixture.mjs";
import {portalTabs} from "../portal-profile.mjs";
import {fleet} from "../release-fixture.mjs";
import {webPrincipal} from "../web-principal.mjs";
import {planWebOwner,applyWebOwner,verifyWebOwner} from "../web-owner-policy.mjs";

const alternate="second@learnrudi.com";
const home="/projects/workspace/home";

test("only a pinned owner audience maps a verified alternate and keeps its actual subject",()=>{
  const env={WEB_OWNER_ALTERNATE:alternate,WORKSPACE_OWNER:owner,ACCESS_AUD:"editor",WORKSPACE_AUD:"online",
    PORTAL_GUEST_AUD:"guest",VIEW_AUD:"reviewed",SHARED_AUD:"shared"};
  const actor={sub:"actual-subject",email:alternate};
  for(const aud of ["reviewed","guest","shared","foreign",undefined])
    assert.equal(webPrincipal(env,actor,aud),actor);
  assert.equal(webPrincipal({...env,VIEW_AUD:"editor"},actor,"editor"),actor);
  assert.equal(webPrincipal({...env,WEB_OWNER_ALTERNATE:undefined},actor,"editor"),actor);
  assert.equal(webPrincipal(env,{...actor,email:"another@learnrudi.com"},"online").email,"another@learnrudi.com");
  for(const aud of ["editor","online"])
    assert.deepEqual(webPrincipal(env,actor,aud),{sub:actor.sub,email:owner});
});

test("both web logins share one base owner, membership and profile without changing audit attribution",async t=>{
  const {send,db,dispose}=await fixture(undefined,{alternate,shared:"shared"});
  t.after(dispose);
  const api="/workspace/api";
  const saved=await send(api,alternate,{action:"save",plan:createPlan("Test plan","2027-01")});
  assert.equal(saved.status,200);
  const {slug}=await saved.json();
  const list=async email=>await (await send(api,email,{action:"list",dashboard:true})).json();
  const first=await list(owner),second=await list(alternate);
  assert.ok(first.creator&&second.creator);
  assert.deepEqual(second,first);
  assert.deepEqual(first.plans.map(p=>p.slug),[slug]);
  const path="/workspace/plans/"+slug;
  assert.equal((await send(path,alternate)).status,200);
  assert.equal((await send(path,alternate,undefined,origin,"shared")).status,401);
  assert.equal((await send(path,"other@example.org")).status,403);
  assert.deepEqual((await db.prepare("SELECT email,role FROM members").all()).results,[{email:owner,role:"owner"}]);
  assert.equal((await db.prepare("SELECT edited_by FROM projects").first()).edited_by,alternate);
  await db.prepare("UPDATE members SET enabled=0").run();
  for(const email of [alternate,owner])assert.equal((await send(path,email)).status,403);
});

test("same approved address is owner on portal editor routes and read-only on reviewer routes",async t=>{
  const email="viewer1@example.org";
  const f=await portalFixture({alternate:email});
  t.after(f.dispose);
  const {db,slug,send,view,shared,editor,origin,access}=f;
  assert.equal((await f.grant({tabs:portalTabs,sendInvite:false})).status,200);
  const second=createPlan("Second project","2027-01");
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES('second',?,'v2',?,1)")
    .bind(f.client,JSON.stringify(second)).run();
  await db.prepare("INSERT INTO members VALUES('second',?,'owner',1)").bind(owner).run();
  const load=async user=>await (await send(home,user,undefined,"owner",origin,"application/json")).json();
  const before=await f.read();
  const data=await load(email);
  assert.deepEqual(data,await load(owner));
  assert.equal(data.plans.length,2);
  for(const path of [editor,home,access,"/projects/second","/projects/portfolio/gantt"]){
    assert.equal((await send(path,email)).status,200,path);
    assert.equal((await send(path,email,undefined,"view")).status,401);
    assert.equal((await send(path,guest,undefined,"guest")).status,401);
    assert.equal((await send(path,guest)).status,403);
  }
  for(const [user,path,aud] of [[email,view,"view"],[guest,shared,"guest"]]){
    const response=await send(path,user,undefined,aud);
    assert.equal(response.status,200);
    assert.doesNotMatch(await response.text(),/PRIVATE|Second project|data-project-role="owner"/);
    assert.equal((await send(path,user,{action:"save"},aud)).status,405);
    assert.equal((await send(editor,user,{action:"save"},aud)).status,401);
  }
  assert.deepEqual(await f.read(),before);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(slug).run();
  for(const user of [owner,email])assert.equal((await send(home,user)).status,403);
});

test("base rollout checks the previous identity before enabling or removing the alternate",async t=>{
  t.mock.method(console,"log",()=>{});
  const {run,base,anchor,one,two}=fleet(t,{guests:true});
  const release=apply=>run(apply,"same source",true);
  const binding=()=>base.config.bindings.find(row=>row.name==="WEB_OWNER_ALTERNATE")?.text;
  await release(true);
  assert.equal(binding(),undefined);
  for(const webOwner of [{alternate},null]){
    base.data.resources.webOwner=webOwner;
    anchor.save({webOwner});
    const count=base.staged;
    await release(false);
    assert.equal(base.staged,count);
    await release(true);
    assert.equal(binding(),webOwner?.alternate);
    assert.equal(anchor.state.releasedAlternate,webOwner?.alternate??null);
    await release(true);
    assert.equal(base.staged,count+1);
  }
  assert.equal(one.staged+two.staged,0);
});

function fake(){
  const app={id:"app",type:"self_hosted",domain:"studio.example.org/projects",app_launcher_visible:false,
    aud:"aud",session_duration:"8h",policies:[{id:"primary",precedence:1}]};
  const primary={id:"primary",name:"Owner",include:[{email:{email:owner}}],decision:"allow"};
  const policies=[primary];
  const options={appId:app.id,domain:app.domain,original:"primary",owner,alternate,action:"link",version:"release"};
  const api=async(path,{method="GET",body}={})=>{
    if(path==="/access/apps/app"){
      if(method==="PUT")Object.assign(app,body);
      return structuredClone(app);
    }
    if(path==="/access/policies?per_page=100")return structuredClone(policies);
    if(path==="/access/policies"&&method==="POST"){
      policies.push({...body,id:"new"});
      return structuredClone(policies.at(-1));
    }
    if(path==="/access/policies/new/usage")return {apps:app.policies[0].id==="new"?[{id:app.id}]:[]};
    const rule=policies.find(p=>path==="/access/policies/"+p.id);
    if(!rule||method!=="GET")throw Error("Unexpected request");
    return structuredClone(rule);
  };
  return {api,options,app,policies};
}

test("exact-app enrollment rejects stale plans, wrong owners and broader policies, and restores the original",async()=>{
  const {api,options,app,policies}=fake();
  const initial=structuredClone(app),primary=structuredClone(policies[0]);
  const plan=await planWebOwner(api,options);
  assert.equal(policies.length,1);
  for(const change of [{domain:"other"},{owner:alternate},{alternate:"someone@example.org"},{version:"different"}])
    await assert.rejects(applyWebOwner(api,{...options,...change},plan.proof,()=>assert.fail()));
  assert.deepEqual(initial,app);
  await assert.rejects(applyWebOwner(api,options,plan.proof,()=>{throw Error("Simulated save failure")}),/save failure/);
  assert.deepEqual(initial,app);
  const save=async link=>{options.link=link};
  await applyWebOwner(api,options,plan.proof,save);
  assert.equal(policies.length,2);
  assert.equal((await planWebOwner(api,options)).change,false);
  assert.equal(await verifyWebOwner(api,app,"primary",owner,options.link),"new");
  await assert.rejects(verifyWebOwner(api,{...app,aud:"wrong"},"primary",owner,options.link));
  const extra={email:{email:"another@example.org"}};
  policies[1].include.push(extra);
  await assert.rejects(planWebOwner(api,options));
  policies[1].include.pop();
  options.action="unlink";
  await applyWebOwner(api,options,(await planWebOwner(api,options)).proof,save);
  assert.deepEqual(initial,app);
  assert.deepEqual(primary,policies[0]);
  assert.equal(options.link,null);
});
