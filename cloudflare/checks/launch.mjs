import {folderTarget,connectFolders,prepareFolders,verifyHosted} from "../client-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {releaseInventory} from "../portal-store.mjs";
import {prepare} from "../request.mjs";
import {activateProject} from "../launch.mjs";
import {signature} from "../client-access.mjs";
import {openLaunch} from "../journal.mjs";
import {campaignSchema} from "../remote-mcp/outreach-schema.mjs";
import {sqliteAdapter} from "../relationships-drill.mjs";
import {upgradeD1Schema} from "../schema-upgrades.mjs";

const email="owner@example.org";
const input={client:"Sample Studio",project:"First pilot",owner:email,ownerName:"Sample",
  month:"2026-12",accent:"#116c62",action:"create",members:[{email:"member@example.org",role:"viewer"}]};
const anchor={receipt:{state:{}},access:{issuer:"https://example.cloudflareaccess.com"}};
const operator={email,account:"verified"};
const zone={name:"learnrudi.com",id:"zone",account:{id:"verified"},status:"active"};

test("unversioned launch checkpoints retain Projects storage for both host styles and portals",async t=>{
  for(const portal of [false,true])for(const short of [false,true]){
    const {run,state,db,store}=provider();
    t.after(()=>db.close());
    const args={...input,...(short?{companySubdomain:"sample-studio"}:{}),
      ...(portal?{action:"portal",portal:{brief:"Reviewed brief"}}:{})};
    const resources=short&&!portal?{companySubdomain:"sample-studio"}:{};
    const request=prepare(args,email,{resources});
    const {target,clientName}=request;
    const {account}=operator;
    assert.equal(target.worker,"sample-studio-projects");
    store.write(portal?{portal:{target},fingerprint:signature([account,email,request]),resources}:
      {key:signature([account,email,target.client,clientName]),resources,projects:[{slug:target.slug,fingerprint:signature(request)}]});
    const gate=portal?url=>Response.redirect(anchor.access.issuer+"/login?kid="+
      (new URL(url).pathname.startsWith("/projects/")?"private":"audience")):undefined;
    assert.throws(()=>run({...args,reviewedWorker:"sample-studio-workspace"},gate),/Resource names changed/);
    assert.equal(state.writes.length,0);
    assert.equal((await run(args,gate)).url,request.url);
    const before=state.writes.length;
    assert.equal((await run(args,gate)).existing,true);
    assert.equal(state.writes.length,before);
    if(!portal)await run({...args,action:"reuse",project:"Later"});
    assert.equal(store.read().resources.resourceStyle,undefined);
    assert.deepEqual(state.workers.map(w=>w.id),["sample-studio-projects"]);
    assert.deepEqual(state.db.map(d=>d.name),["sample-studio-projects-db"]);
    assert.deepEqual(state.buckets.map(b=>b.name),["sample-studio-projects-files"]);
  }
});

test("a missing receipt never creates a second workspace over legacy resources",async t=>{
  for(const [key,item] of [["db",{name:"sample-studio-projects-db"}],["buckets",{name:"sample-studio-projects-files"}],
      ["workers",{id:"sample-studio-projects"}],["domains",{service:"sample-studio-projects"}]]){
    const {run,state,db,store}=provider();
    t.after(()=>db.close());
    state[key].push(item);
    await assert.rejects(run({...input,companySubdomain:"sample-studio"}),/original launch receipt/);
    assert.equal(state.writes.length,0);
    assert.equal(store.read(),undefined);
  }
});

test("validated names, branding, unique human grants and RUDI-only protections",()=>{
  for(const change of [{client:".."}, {project:"/"}, {logo:"javascript:unsafe"}, {owner:"*"},
    {members:[{email,role:"viewer"}]}, {members:[{email:"other@example.org",role:"owner"}]},
    {previewOnly:true},{client:"RUDI"},{client:"RUDI",action:"reuse"}])
    assert.throws(()=>prepare({...input,...change},email));
  const request=prepare({...input,members:[],client:"RUDI",project:"Building RUDI Projects",action:"reuse"},email);
  assert.throws(()=>openLaunch(operator,request,{}, {read(){}}),/protected/);
  assert.throws(()=>openLaunch(operator,prepare({...input,action:"reuse"},email),{}, {read(){}}),/receipt/);
});

function provider(){
  const db=new DatabaseSync(":memory:");
  const state={db:[],buckets:[],workers:[],domains:[],policies:[],apps:[],writes:[]};
  async function api(path,{method="GET",body}={}){
    if(path.startsWith("/zones?"))return [zone];
    if(path.endsWith("/routes"))return [];
    if(path.endsWith("/query")){
      if(!body.sql.startsWith("SELECT")&&body.sql!=="PRAGMA table_info(projects)")state.writes.push(body.sql);
      return [{success:true,results:db.prepare(body.sql).all(...body.params)}];
    }
    if(method!=="GET")state.writes.push(method+" "+path);
    const add=(items,item)=>{items.push(item);return item};
    if(path.startsWith("/d1/database"))return body?add(state.db,{...body,uuid:"db"}):state.db;
    if(path==="/r2/buckets")return body?add(state.buckets,{...body,creation_date:"today"}):{buckets:state.buckets};
    if(path.endsWith("/domains/managed"))return {enabled:false};
    if(path.endsWith("/domains/custom"))return {domains:[]};
    if(path.includes("/objects/")){
      state.files??=new Map();
      if(body)state.files.set(path,body);
      return state.files.get(path);
    }
    if(path.endsWith("/schedules"))return {schedules:[]};
    if(path.includes("/deployments?"))return {deployments:[{versions:[{version_id:state.workers[0].etag,percentage:100}]}]};
    if(path.includes("/versions/"))return {id:state.workers[0].etag,resources:{script:state.workers[0],bindings:state.metadata.bindings}};
    if(path==="/workers/scripts")return state.workers;
    if(path==="/workers/domains")return state.domains;
    if(path.startsWith("/access/policies?"))return state.policies;
    if(path.startsWith("/access/apps?"))return state.apps;
    if(path==="/access/policies")return add(state.policies,{...body,id:state.policies.length?"owner":"policy"});
    if(path==="/access/policies/owner")return state.policies[1];
    if(path.startsWith("/access/apps/app/policies?"))return [state.policies[0]];
    if(path==="/access/policies/policy"){
      if(body)Object.assign(state.policies[0],body);
      return state.policies[0];
    }
    if(path==="/access/apps")return add(state.apps,{...body,id:state.apps.length?"editor":"app",aud:state.apps.length?"private":"audience"});
    if(path==="/access/apps/editor")return state.apps[1];
    if(path==="/access/apps/app")return state.apps[0];
    if(["/workers/scripts/sample-studio-projects","/workers/scripts/sample-studio-workspace"].includes(path)){
      state.metadata=JSON.parse(body.get("metadata"));
      const worker={id:path.split("/").at(-1),etag:state.workers.length?"v1":"stage"};
      state.workers[0]=worker;
      return worker;
    }
    if(path.endsWith("/subdomain"))return {enabled:false,previews_enabled:false};
    if(path.endsWith("/settings"))return state.metadata;
    if(path.includes("/domains/changeset"))return {added:body,updated:[],removed:[],conflicting:state.conflicts??[]};
    if(path.endsWith("/domains/records"))return add(state.domains,{...body.origins[0],id:"route",service:state.workers[0].id});
    throw Error(path);
  }
  let receipt;
  const store={read:()=>structuredClone(receipt),write:value=>{receipt=structuredClone(value)}};
  const signIn=async url=>Response.redirect(anchor.access.issuer+"/cdn-cgi/access/login/"+new URL(url).hostname,302);
  const run=(request=input,probe=signIn)=>activateProject({...operator,api},prepare(request,email,store.read()),anchor,store,probe);
  return {db,state,run,store,api,signIn};
}

test("onboarding checks and pins an installed D1 history before reusing a workspace",async t=>{
  const {run,state,db,store}=provider();
  t.after(()=>db.close());
  assert.equal((await run()).ledger,undefined);
  const {target}=prepare(input,email,store.read());
  const {organization}=await campaignSchema((sql,params=[])=>db.prepare(sql).all(...params),target,true);
  const upgrade=through=>upgradeD1Schema(sqliteAdapter(db),organization,target.client,undefined,through);
  await upgrade(1);
  const earlier=store.read(),writes=state.writes.length;
  const next={...input,action:"reuse",project:"Second pilot"};
  await assert.rejects(run(next),/Incomplete or unknown/);
  assert.deepEqual(store.read(),earlier);
  assert.equal(state.writes.length,writes);
  const complete=await upgrade(2);
  const {ledger}=await run(next);
  assert.equal(ledger.version,2);
  assert.deepEqual(ledger.applied.map(step=>step.checksum),complete.applied.map(step=>step.checksum));
  assert.deepEqual(store.read().resources.onboardingD1,ledger);
  assert.ok(!JSON.stringify(ledger).includes(organization));
  const done=state.writes.length;
  assert.deepEqual((await run(next)).ledger,ledger);
  assert.equal(state.writes.length,done);
  const stale=store.read();
  stale.resources.onboardingD1.applied[0].appliedAt++;
  store.write(stale);
  await assert.rejects(run({...next,project:"Third pilot"}),/Installed D1 history/);
  assert.deepEqual(store.read(),stale);
  assert.equal(state.writes.length,done);
  assert.equal(db.prepare("SELECT count(*) AS n FROM projects").get().n,2);
});

test("a branded portal needs both audiences and preserves existing choices when resumed",async t=>{
  const {run,state,db,store}=provider();
  t.after(()=>db.close());
  const launch={...input,action:"portal",portal:{brief:"Reviewed brief"}};
  const gate=url=>Response.redirect(anchor.access.issuer+"/login?kid="+(new URL(url).pathname.startsWith("/projects/")?"private":"audience"));
  await assert.rejects(run(launch,()=>Response.redirect(anchor.access.issuer+"/login?kid=audience")),/challenge/);
  assert.equal(db.prepare("SELECT active FROM projects").get().active,0);
  assert.equal(state.apps.length,2);
  assert.equal(store.read().portal.target.worker,"sample-studio-workspace");
  assert.equal(store.read().resources.resourceStyle,"workspace");
  assert.equal(state.db[0].name,"sample-studio-workspace-db");
  assert.equal(state.buckets[0].name,"sample-studio-workspace-files");
  assert.equal((await run(launch,gate)).viewerURL,"https://sample-studio-projects.learnrudi.com/first-pilot/");
  assert.deepEqual(db.prepare("SELECT role FROM members").all().map(m=>m.role),["owner"]);
  assert.equal(db.prepare("SELECT tabs FROM viewer_access").get().tabs,'["overview"]');
  db.exec("UPDATE viewer_access SET tabs='[]',revision=2");
  const count=state.writes.length;
  assert.equal((await run(launch,gate)).existing,true);
  assert.equal(db.prepare("SELECT tabs FROM viewer_access").get().tabs,"[]");
  assert.equal(state.writes.length,count);
  const {standard,portals}=await releaseInventory(["sample-studio"],()=>store);
  assert.equal(standard.length,0);
  assert.equal(portals[0].build,portals[0].prior.build);
  assert.ok(!portals[0].source.includes("Reviewed brief"));
  await assert.rejects(run({...input,action:"reuse"}),/portal/);
  state.files.values().next().value[0]=0;
  await assert.rejects(run(launch,gate),/Unverified portal profile/);
});

test("a new client stays disabled on failed login, retries safely, then reuses isolated storage",async t=>{
  const {run,state,db}=provider();
  t.after(()=>db.close());
  await assert.rejects(run(input,async()=>new Response("")),/redirect/);
  assert.equal(db.prepare("SELECT active FROM projects").get().active,0);
  const created=await run();
  assert.equal(created.url,"https://sample-studio-projects.learnrudi.com/projects/first-pilot");
  assert.equal(created.existing,false);
  assert.equal(state.workers[0].id,"sample-studio-workspace");
  const writes=state.writes.length;
  assert.equal((await run()).existing,true);
  assert.equal(state.writes.length,writes);
  await assert.rejects(run({...input,owner:"other@example.org"}),/different launch/);
  const another={...input,action:"reuse",project:"Second",owner:"other@example.org",members:[]};
  await run(another);
  for(const key of ["db","buckets","workers","domains","apps","policies"])assert.equal(state[key].length,1);
  assert.equal(state.policies[0].include.length,3);
  assert.equal(db.prepare("SELECT count(*) n FROM projects WHERE active=1").get().n,2);
  assert.equal(db.prepare("SELECT count(*) n FROM members WHERE project='second'").get().n,1);
  assert.equal(db.prepare("SELECT role FROM members WHERE project='first-pilot' AND email='member@example.org'").get().role,"viewer");
  state.policies[0].include.push({everyone:{}});
  await assert.rejects(run(another),/individual/);
});

test("launch refuses a preexisting path, changes to Worker ownership and manual grant changes",async t=>{
  const {run,state,db}=provider();
  t.after(()=>db.close());
  await run();
  state.apps.push({domain:"unrelated.example.org",destinations:[{uri:"sample-studio-projects.learnrudi.com/private"}]});
  await assert.rejects(run(),/already covers/);
  state.apps.pop();
  state.workers[0].etag="changed";
  await assert.rejects(run(),/Worker ownership/);
  state.workers[0].etag="v1";
  db.exec("UPDATE members SET enabled=0");
  await assert.rejects(run(),/membership differs/);
  assert.equal(db.prepare("SELECT max(enabled) AS enabled FROM members").get().enabled,0);
});

test("DNS conflicts leave a disabled project and never claim an existing hostname in Access",async t=>{
  const {run,state,db}=provider();
  t.after(()=>db.close());
  state.conflicts=["existing site"];
  await assert.rejects(run(),/Unsafe hostname/);
  assert.equal(state.apps.length+state.policies.length+state.domains.length,0);
  assert.equal(state.metadata.bindings.some(b=>b.name==="ACCESS_AUD"),false);
  assert.equal(db.prepare("SELECT active FROM projects").get().active,0);
  state.conflicts=[];
  assert.equal((await run()).existing,false);
});

test("short host, owner campaign, retry and another initiative keep a single customer store",async t=>{
  const {run,state,db,store}=provider();
  t.after(()=>db.close());
  const start={...input,members:[],companySubdomain:"sample-studio",initiativeType:"campaign"};
  await assert.rejects(run(start,async url=>new URL(url).pathname==="/"?new Response(""):
    Response.redirect(anchor.access.issuer+"/cdn-cgi/access/login/"+new URL(url).hostname,302)),/redirect/);
  assert.equal(db.prepare("SELECT active FROM projects").get().active,0);
  assert.equal(store.read().resources.companySubdomain,"sample-studio");
  assert.equal(store.read().resources.resourceStyle,"workspace");
  assert.equal(state.workers[0].id,"sample-studio-workspace");
  assert.equal(state.db[0].name,"sample-studio-workspace-db");
  assert.equal(state.buckets[0].name,"sample-studio-workspace-files");
  await assert.rejects(run(input),/cannot change hosts/);
  assert.equal((await run(start)).url,"https://sample-studio.learnrudi.com/projects/first-pilot");
  const writes=state.writes.length;
  assert.equal((await run(start)).existing,true);
  assert.equal(state.writes.length,writes);
  assert.equal(JSON.parse(db.prepare("SELECT document FROM projects").get().document).type,"campaign");
  assert.equal(db.prepare("SELECT count(*) n FROM members").get().n,1);
  await run({...start,action:"reuse",project:"Second",initiativeType:"project"});
  for(const key of ["db","buckets","workers","domains","apps","policies"])assert.equal(state[key].length,1);
  assert.equal(state.domains[0].hostname,"sample-studio.learnrudi.com");
  assert.equal(db.prepare("SELECT count(*) n FROM projects WHERE active=1").get().n,2);
});

test("v2 attachment verifies the live type, owner and receipt without changing the existing campaign, Worker or grants",async t=>{
  const {run,state,db,store,api,signIn}=provider();
  t.after(()=>db.close());
  const req={...input,companySubdomain:"sample-studio",initiativeType:"campaign"};
  const selection=folderTarget({client:input.client,type:"campaign",owner:email,slug:"first-pilot"},"sample-studio");
  const opts={operator:{...operator,api},store,selection,issuer:anchor.access.issuer};
  const verify=(...args)=>verifyHosted(...args,signIn);
  let saved;
  const folders=(link,approval)=>{
    if(approval)saved=link;
    return {folder:"workspace/initiatives/campaigns/first-pilot",identity:saved?{"hosted.json":"one"}:{},
      missing:saved?[]:["hosted.json"],legacy:{}};
  };
  const finish=prepareFolders(prepare(req,email),"sample-studio",undefined,folders);
  await run(req);
  const before=state.writes.length;
  const result=await connectFolders(opts,verify,folders);
  assert.equal(saved,undefined);
  const changed={...opts,store:{read:()=>({...store.read(),revision:crypto.randomUUID()})}};
  await assert.rejects(connectFolders(changed,verify,folders),/Registration changed/);
  await assert.rejects(connectFolders({...opts,apply:true,proof:"stale"},verify,folders),/changed/);
  assert.equal(saved,undefined);
  assert.equal((await connectFolders({...opts,apply:true,proof:result.proof},verify,folders)).status,"connected");
  assert.equal(saved.url,selection.url);
  const again=await connectFolders(opts,verify,folders);
  assert.equal((await connectFolders({...opts,apply:true,proof:again.proof},verify,folders)).status,"current");
  assert.equal(await finish(opts.operator,store,opts.issuer,verify),result.folder);
  await assert.rejects(verify(opts.operator,store.read(),{...selection,type:"project"},opts.issuer),/type/);
  db.exec("UPDATE members SET enabled=0 WHERE role='owner'");
  await assert.rejects(connectFolders(opts,verify,folders),/active owner/);
  assert.equal(state.writes.length,before);
  assert.equal(db.prepare("SELECT count(*) n FROM projects").get().n,1);
  assert.throws(()=>prepareFolders(prepare(req,email),"other",store.read(),folders),/selected client/);
  assert.throws(()=>prepareFolders(prepare(input,email),"sample-studio",undefined,folders),/short address/);
  assert.throws(()=>folderTarget({...selection,client:input.client,slug:"../escape"},"sample-studio"),/identity/);
});
