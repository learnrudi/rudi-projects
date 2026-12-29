import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {identityFixture} from "../identity-fixture.mjs";
import {management} from "../remote-mcp/workforce-catalog.mjs";
import {owner} from "../mcp-fixture.mjs";

const key=()=>crypto.randomUUID();
const org={organization:"rudi"};
const source={kind:"source",sourceId:"api-repo",resource:"example/platform",connector:"git",enabled:true};
const expiry=()=>new Date(Date.now()+3600000).toISOString();
const spec={role:"Engineer",skills:["Testing"],connectors:["git"]};
async function setup(t){
  const {db,client,route}=await identityFixture(t);
  for(const file of ["directory","workforce"]){
    const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  const {read,call}=await client();
  const create=(name,supervisor)=>read("initiatives_create",{...org,name,supervisor,month:"2027-01",type:"project",requestId:key()});
  const first=await create("Services","Avery"),second=await create("Integration","Sam");
  const member={name:"Engineer",type:"agent",role:"Build services",skills:"SQL",supervisor:"Avery"};
  const {id}=first;
  const added=await read("teams_member_save",{...org,id,revision:first.revision,member,requestId:key()});
  const profileId=(await read("directory_list",{...org,query:"Engineer"})).items[0].id;
  const preview=proposal=>read("workforce_manage_preview",{...org,proposal});
  const request=async proposal=>({...org,proposal,reviewVersion:(await preview(proposal)).reviewVersion,requestId:key()});
  const save=async proposal=>read("workforce_manage_apply",await request(proposal));
  const list=(section,args={})=>read("workforce_catalog",{...org,section,...args});
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const ceiling={kind:"initiative",id,sourceId:source.sourceId,actions:["read"]};
  const grant={...ceiling,kind:"assignment",profileId,expiresAt:expiry()};
  const check=(extra={})=>read("workforce_access_check",{...org,id,profileId,sourceId:source.sourceId,action:"read",...extra});
  const capabilities={kind:"capabilities",profileId,skills:spec.skills,connectors:spec.connectors};
  const policy=async()=>{await save(source);await save(ceiling);await save(grant)};
  return {db,read,call,route,first,second,profileId,added,id,member,preview,request,save,list,check,run,grant,ceiling,capabilities,policy};
}

test("shared capabilities drive staffing without transferring data, policies or duties",async t=>{
  const {read,call,second,member,profileId,request,list,check,capabilities,route,save}=await setup(t);
  await save({kind:"title",profileId,title:"Backend Engineer"});
  assert.equal((await list("profiles",{profileId})).items[0].title,"Backend Engineer");
  const legacy=await read("teams_recommend",{...org,id:second.id,role:"Developer",skills:["SQL"],connectors:[]});
  assert.deepEqual(legacy.items[0].priorUse[0].skills,["SQL"]);
  assert.equal(legacy.needsReview,true);
  const draft=await request(capabilities);
  const profiles=async()=>(await list("profiles",{profileId})).items[0];
  assert.deepEqual((await profiles()).skills,[]);
  for(const input of [{...draft,organization:route.id},{...draft,organization:undefined},
    {...draft,proposal:{...capabilities,skills:["Other"]}},{...draft,proposal:{...capabilities,token:"invalid"}}])
    assert.ok((await call("workforce_manage_apply",input)).isError);
  const apply=()=>read("workforce_manage_apply",draft);
  assert.equal((await apply()).state,"saved");
  assert.equal((await apply()).duplicate,true);
  assert.deepEqual((await profiles()).skills,["Testing"]);
  const advice=await read("teams_recommend",{...org,id:second.id,...spec});
  assert.equal(advice.items[0].profileId,profileId);
  assert.equal(advice.needsReview,false);
  assert.equal(advice.supervisor,"Sam");
  assert.equal((await read("teams_recommend",{...org,id:second.id,...spec,skills:["Security"]})).needsReview,true);
  const reuse={...org,id:second.id,profileId,revision:second.revision,requestId:key(),
    member:{...member,skills:"Testing",role:"Test integrations",supervisor:advice.supervisor}};
  await read("teams_member_save",{...reuse,preview:true});
  await read("teams_member_save",reuse);
  const p=await profiles();
  assert.equal(p.memberships.length,2);
  assert.deepEqual(p.memberships.map(m=>m.role).sort(),["Build services","Test integrations"]);
  assert.equal((await check({id:second.id})).policyAllows,false);
  assert.equal((await read("workforce_history",{...org,profileId})).total,2);
  assert.ok((await call("workforce_manage_apply",{...draft,requestId:key()})).isError);
});

test("source, initiative, member and exact task intersect and old grants cannot revive",async t=>{
  const {id,save,check,call,grant,ceiling,added,read,list,run,request}=await setup(t);
  assert.equal((await check()).policyAllows,false);
  await save(source);
  const rejects=async proposal=>assert.ok((await call("workforce_manage_preview",{...org,proposal})).isError);
  await rejects(grant);
  await rejects({...source,resource:"https://example.test/"});
  await save(ceiling);
  await rejects({...grant,actions:["write"]});
  await rejects({...grant,expiresAt:undefined});
  await rejects({...grant,expiresAt:"2001-02-02T00:00:00.000Z"});
  await rejects({...grant,taskId:key()});
  await rejects({...grant,runId:key()});
  const work=await read("tasks_save",{...org,id,revision:added.revision,requestId:key(),
    task:{name:"Review API",start:"2027-01-03",assignee:"Engineer"}});
  const taskId=work.taskId;
  await save({...grant,taskId});
  const decision=await check({taskId});
  assert.equal(decision.policyAllows,true,JSON.stringify(decision));
  assert.equal(decision.providerAuthorized,false);
  for(const input of [{},{taskId:key()},{taskId,action:"write"},{taskId,profileId:key()}])
    assert.equal((await check(input)).policyAllows,false);
  await read("tasks_save",{...org,id,revision:work.revision,requestId:key(),task:{id:taskId,assignee:"Avery"}});
  assert.equal((await list("policies",{id})).total,1);
  await save(grant);
  assert.equal((await check()).policyAllows,true);
  await run("UPDATE workforce_policies SET expires='2020-01-01T00:00:00.000Z' WHERE member<>''");
  assert.equal((await check()).policyAllows,false);
  await save(grant);
  const old=await request({...source,enabled:false});
  await save({...ceiling,actions:[]});
  assert.ok((await call("workforce_manage_apply",old)).isError);
  await save(ceiling);
  assert.equal((await check()).policyAllows,false);
  await save(grant);
  await save({...source,enabled:false});
  await save(source);
  assert.equal((await list("policies",{id})).total,0);
  assert.equal((await check()).policyAllows,false);
});

test("Program grouping is independent of membership, approval and initiative revisions",async t=>{
  const {id,second,save,list,check,added,read,call,request,run}=await setup(t);
  const p={kind:"program",programId:"delivery",name:"Service Delivery",initiativeIds:[id,second.id]};
  const approved=await request(p);
  await read("workforce_manage_apply",approved);
  assert.deepEqual((await list("programs")).items[0].initiativeIds,p.initiativeIds);
  assert.equal((await read("initiatives_read",{...org,id})).revision,added.revision);
  assert.equal((await check({id:second.id})).policyAllows,false);
  await save({...p,initiativeIds:[]});
  assert.equal((await list("programs")).total,0);
  await run("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)",id);
  assert.ok((await call("workforce_manage_apply",approved)).isError);
  assert.ok((await call("workforce_manage_preview",{...org,proposal:p})).isError);
});

test("permission loss during the atomic apply blocks every write and replay",async t=>{
  const {id,db,run,save,ceiling,grant,request,check,list}=await setup(t);
  await save(source);
  await save(ceiling);
  const input=await request(grant);
  const DB={withSession:()=>({prepare:sql=>db.prepare(sql),async batch(statements){
    await run("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)",id);
    return db.batch(statements);
  }})};
  const fresh=await management({DB},{email:owner,sub:"user"},"workforce_manage_preview",input);
  const result=await management({DB},{email:owner,sub:"user"},"workforce_manage_apply",{...input,reviewVersion:fresh.reviewVersion});
  assert.ok(result.error);
  assert.equal((await check()).policyAllows,false);
  await run("UPDATE members SET enabled=1");
  assert.equal((await list("policies",{id})).total,0);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM workspace_setups WHERE actor<>'policy'").first("n"),2);
});

test("an archived Team or a change of duties clears assignment policies permanently",async t=>{
  const {id,read,added,policy,list,check}=await setup(t);
  await policy();
  const next=await read("teams_member_save",{...org,id,revision:added.revision,requestId:key(),
    previous:"Engineer",member:{name:"Engineer",role:"Review only"}});
  assert.equal((await check()).policyAllows,false);
  assert.equal((await list("policies",{id})).total,1);
  const archived=await read("initiatives_update",{...org,id,revision:next.revision,requestId:key(),status:"Archived"});
  assert.equal((await list("policies",{id})).total,0);
  await read("initiatives_update",{...org,id,revision:archived.revision,requestId:key(),status:"Automatic"});
  assert.equal((await check()).policyAllows,false);
  const log=await read("workforce_history",{...org,id});
  assert.equal(log.items.filter(row=>row.change.kind==="withdrawn").length,2);
});

test("merging never pools capabilities or carries an initiative grant to another Team",async t=>{
  const {read,call,second,member,profileId,check,policy,save,list,capabilities}=await setup(t);
  await read("teams_member_save",{...org,id:second.id,revision:second.revision,distinctProfile:true,
    requestId:key(),member:{...member,supervisor:"Sam"}});
  const other=(await read("directory_list",{...org,query:"Engineer"})).items.find(p=>p.id!==profileId);
  await policy();
  await save(capabilities);
  const proposal={keepProfileId:other.id,sourceProfileIds:[profileId]};
  const input={...org,proposal};
  assert.ok((await call("directory_merge_preview",input)).isError);
  await save({...capabilities,profileId:other.id});
  const preview=await read("directory_merge_preview",input);
  assert.equal(preview.sharedCapabilities.length,2);
  assert.equal(preview.placements.filter(p=>p.policyCount===1).length,1);
  await read("directory_merge_apply",{...input,reviewVersion:preview.reviewVersion,requestId:key()});
  assert.equal((await check()).policyAllows,false);
  assert.equal((await check({profileId:other.id})).policyAllows,true);
  assert.equal((await check({id:second.id,profileId:other.id})).policyAllows,false);
  assert.equal((await list("profiles",{profileId:other.id})).items[0].memberships.length,2);
});

test("an Operation policy requires an active claim from this assignee on this run",async t=>{
  const {id,run,save,check,grant,ceiling,profileId}=await setup(t);
  await save(source);
  await save(ceiling);
  const runId=key();
  await run("UPDATE projects SET document=json_set(document,'$.type','role') WHERE slug=(SELECT project FROM plan_ids WHERE plan_uuid=?)",id);
  const record=async(version,state)=>run(`INSERT INTO operation_records(project,record,kind,version,document,actor,request_key,fingerprint,action)
    SELECT project,?,'run',?,?,'worker',?,'test','claim' FROM plan_ids WHERE plan_uuid=?`,runId,version,
    JSON.stringify({id:runId,steps:[{state,assignee:"Engineer"}]}),key(),id);
  await record(1,"Claimed");
  await save({...grant,runId});
  assert.equal((await check({profileId,runId})).policyAllows,true);
  assert.equal((await check()).policyAllows,false);
  await record(2,"Done");
  assert.equal((await check({runId})).policyAllows,false);
});

test("original-only capabilities preserve content, deny filed originals and recheck history",async t=>{
  const {db,read,call,run,request}=await setup(t);
  const slug="design-pilot";
  const team=[{name:"Reviewer",role:"Review",type:"agent",supervisor:"Avery"},{name:"Avery",role:"Owner",type:"human"}];
  const doc=JSON.stringify({name:"Pilot",month:"2027-01",tasks:[],team});
  await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,'rudi','rev',?,1)",slug,doc);
  await run("INSERT INTO members VALUES(?,?,'owner',1)",slug,owner);
  const agent=(await read("directory_list",{...org,query:"Reviewer"})).items[0];
  const profileId=agent.id,id=agent.memberships[0].id;
  const proposal={kind:"capabilities",profileId,skills:["Review"],connectors:[]};
  const approved=await request(proposal);
  const apply=()=>call("workforce_manage_apply",approved);
  const reject=async()=>assert.ok((await apply()).isError);
  await run("INSERT INTO workspace_clients VALUES('fixture',?,'Test','test',1)",owner);
  await run("INSERT INTO workspace_client_plans VALUES(?,?,'fixture',1)",owner,slug);
  await reject();
  await run("DELETE FROM workspace_client_plans WHERE project=?",slug);
  assert.ok(!(await apply()).isError);
  assert.equal((await read("workforce_history",{...org,profileId})).total,1);
  assert.ok((await call("workforce_manage_preview",{...org,proposal:{kind:"title",profileId,title:"Editor"}})).isError);
  assert.ok((await call("workforce_catalog",{...org,section:"policies",id})).isError);
  assert.equal(await db.prepare("SELECT document FROM projects WHERE slug=?").bind(slug).first("document"),doc);
  await run("UPDATE members SET enabled=0 WHERE project=?",slug);
  await reject();
  assert.ok((await call("workforce_history",{...org,profileId})).isError);
});

test("supervised manager recognizes legacy separators and reviews cross-name matches before creating",async t=>{
  const {read,call,second,save,capabilities,profileId,db}=await setup(t);
  await save(capabilities);
  const {id,revision}=second;
  const prior=await read("teams_list",{...org,id});
  const manager=prior.items.find(m=>m.type==="agent");
  const change=await read("teams_member_save",{...org,id,revision,previous:manager.name,requestId:key(),
    member:{name:manager.name,skills:"Planning, rudi-initiative-manager; Review"}});
  const result=await read("teams_recommend",{...org,id,...spec});
  assert.equal(result.manager,manager.name);
  assert.equal(result.items[0].profileId,profileId);
  const member={name:"API specialist",type:"agent",role:"Build API",skills:"Testing",supervisor:"Sam"};
  const args={...org,id,revision:change.revision,member,requestId:key()};
  for(const preview of [true,false]){
    const blocked=await call("teams_member_save",{...args,preview});
    assert.ok(blocked.isError);
    assert.match(JSON.stringify(blocked.content),/teams_recommend/);
  }
  assert.equal((await read("teams_list",{...org,id})).revision,change.revision);
  await read("teams_member_save",{...args,distinctProfile:true,preview:true});
  const setupPlan={profiles:[{key:"specialist",type:"agent",name:member.name},{key:"lead",type:"human",name:"Jamie"}],
    selected:["qa"],initiatives:[{key:"qa",name:"Launch checks",type:"operation",month:"2027-01",supervisor:"lead",
      members:[{profile:"specialist",role:member.role,skills:"Testing",supervisor:"lead"}]}]};
  const review=await read("workforce_preview",{...org,proposal:setupPlan});
  assert.ok(review.items[0].gaps.some(s=>s.includes(profileId)));
  await save({...capabilities,skills:["Design"]});
  assert.ok((await call("workforce_apply",{...org,proposal:setupPlan,requestId:key(),reviewVersion:review.reviewVersion})).isError);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM workforce_profiles WHERE name=?").bind(member.name).first("n"),0);
});
