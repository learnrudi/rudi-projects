import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {identityFixture} from "../identity-fixture.mjs";
import {owner} from "../mcp-fixture.mjs";
import {mergeProfiles} from "../remote-mcp/profile-merge.mjs";
import {workspaceAction} from "../workspace.mjs";

const organization="rudi";
const key=()=>crypto.randomUUID();
const input=(name,supervisor)=>({organization,name,supervisor,requestId:key(),month:"2027-01",type:"project"});
async function setup(t){
  const {db,client,route}=await identityFixture(t);
  for(const sql of readFileSync(new URL("../directory.sql",import.meta.url),"utf8").trim().split(/;\n\n/))await db.prepare(sql).run();
  for(const sql of readFileSync(new URL("../workforce.sql",import.meta.url),"utf8").trim().split(/;\n\n/))await db.prepare(sql).run();
  const {read,call}=await client();
  const list=async args=>(await read("directory_list",{organization,...args})).items;
  const create=(name,supervisor)=>read("initiatives_create",input(name,supervisor));
  const a=await create("First","Avery"),b=await create("Second","Sam");
  const add=(p,supervisor)=>({organization,id:p.id,revision:p.revision,requestId:key(),
    member:{name:"Scout",type:"agent",role:"Research",skills:"reports · planning",supervisor}});
  await read("teams_member_save",add(a,"Avery"));
  const duplicate=add(b,"Sam");
  assert.ok((await call("teams_member_save",duplicate)).isError);
  await read("teams_member_save",{...duplicate,distinctProfile:true});
  const [one,two]=await list({query:"Scout"});
  const proposal={keepProfileId:one.id,sourceProfileIds:[two.id]};
  const preview=(p=proposal)=>read("directory_merge_preview",{organization,proposal:p});
  const apply=async()=>({organization,proposal,requestId:key(),reviewVersion:(await preview()).reviewVersion});
  const run=(sql,...params)=>db.prepare(sql).bind(...params).run();
  const snapshot=async()=>Promise.all(["projects","members","project_signin_links","plan_activity"].map(async table=>
    (await db.prepare("SELECT * FROM "+table).all()).results));
  return {db,run,route,read,call,list,one,two,proposal,preview,apply,snapshot};
}

test("review merges only directory references across Teams, preserving projects, access and history",async t=>{
  const {db,run,read,call,list,one,two,proposal,preview,apply,snapshot,route}=await setup(t);
  await run("INSERT INTO workspace_team_titles(owner,profile_id,title) VALUES(?,?,'Lead')",owner,two.id);
  const before=await snapshot();
  const change=await preview();
  assert.equal(change.moveCount,1);
  assert.deepEqual(change.placements.map(p=>p.supervisor).sort(),["Avery","Sam"]);
  assert.deepEqual(await snapshot(),before);
  for(const args of [{organization:route.id,proposal},{proposal},{organization,proposal:{...proposal,sourceProfileIds:[one.id]}},
    {organization,proposal:{...proposal,sourceProfileIds:[key()]}},{organization,proposal:{...proposal,sourceProfileIds:[(await list({query:"Avery"}))[0].id]}}])
    assert.ok((await call("directory_merge_preview",args)).isError);
  const request=await apply();
  assert.ok((await call("directory_merge_apply",{...request,reviewVersion:"a".repeat(64)})).isError);
  const saved=await read("directory_merge_apply",request);
  assert.equal(saved.state,"saved");
  assert.ok((await read("directory_merge_apply",request)).duplicate);
  assert.ok((await call("directory_merge_apply",{...request,reviewVersion:"f".repeat(64)})).isError);
  assert.deepEqual(await snapshot(),before);
  const scouts=await list({query:"Scout"});
  assert.equal(scouts.length,1);
  assert.equal(scouts[0].id,one.id);
  assert.equal(scouts[0].memberships.length,2);
  assert.equal(scouts[0].sameNameProfiles,1);
  assert.equal(await db.prepare("SELECT profile_id FROM workspace_team_titles").first("profile_id"),one.id);
  await run("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)",two.memberships[0].id);
  assert.ok((await call("directory_merge_apply",request)).isError);
});

test("recheck every placement at commit and roll back changes if the receipt fails",async t=>{
  const {db,run,apply,proposal,call,list,one}=await setup(t);
  const input=await apply();
  await run("CREATE TRIGGER deny_receipt BEFORE INSERT ON workspace_setups BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.ok((await call("directory_merge_apply",input)).isError);
  assert.equal((await list({query:"Scout"})).length,2);
  await run("DROP TRIGGER deny_receipt");
  const actor={email:owner,sub:"test"};
  const DB={withSession:()=>({prepare:sql=>db.prepare(sql),async batch(statements){
    await run("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)",one.memberships[0].id);
    return db.batch(statements);
  }})};
  const change=await mergeProfiles({DB},actor,"directory_merge_preview",{proposal});
  assert.ok(change.reviewVersion);
  assert.ok((await mergeProfiles({DB},actor,"directory_merge_apply",{...input,reviewVersion:change.reviewVersion})).error);
  assert.ok((await call("directory_merge_preview",{organization,proposal})).isError);
  assert.equal(await db.prepare("SELECT count(*) n FROM workforce_profiles WHERE name='Scout'").first("n"),2);
  assert.equal(await db.prepare("SELECT count(*) n FROM workspace_setups").first("n"),0);
});

test("staffing filters use a single placement, hide raw configuration, and require explicit ID for an existing human",async t=>{
  const {run,read,call,list,one}=await setup(t);
  await run("UPDATE projects SET document=json_set(document,'$.team[2].connectors','Calendar · CRM','$.team[2].context','secret detail') WHERE slug=(SELECT project FROM plan_ids WHERE plan_uuid=?)",one.memberships[0].id);
  const candidates=await list({skill:"Planning",connector:"crm"});
  assert.deepEqual(candidates.map(p=>p.id),[one.id]);
  assert.equal(candidates[0].memberships[0].connectorCount,2);
  assert.doesNotMatch(JSON.stringify(candidates),/Calendar|secret detail|planning/i);
  assert.equal((await list({connector:"Cal"})).length,0);
  assert.equal((await list({query:"Scout"}))[0].sameNameProfiles,2);
  const target=await read("initiatives_read",{organization,id:one.memberships[0].id});
  await read("initiatives_update",{organization,id:target.id,revision:target.revision,requestId:key(),status:"Archived"});
  assert.equal((await list({connector:"crm"})).length,0);
  assert.equal((await list({connector:"crm",includeArchived:true}))[0].archivedOnly,true);
  const third=input("Third","Avery");
  assert.ok((await call("initiatives_create",third)).isError);
  const person=(await list({query:"Avery",includeArchived:true}))[0];
  await read("initiatives_create",{...third,supervisorProfileId:person.id});
  assert.equal((await list({query:"Avery",includeArchived:true}))[0].memberships.length,2);
  assert.equal((await list({query:"Project Manager",includeArchived:true}))[0].memberships.length,3);
});

test("a web import pauses for a deliberate selection and reuses the chosen ID without editing the source",async t=>{
  const {db,list}=await setup(t);
  const env={DB:db,WORKSPACE_OWNER:owner,CLIENT:"rudi",TASK_MANAGER:"1",HOST:"rudi-projects.learnrudi.com",ACCESS_AUD:"pilot",WORKSPACE_AUD:"base"};
  const plan={type:"project",name:"Imported",month:"2027-01",team:[{name:"Avery",type:"human",role:"Lead"}],tasks:[]};
  const save=teamChoices=>workspaceAction(env,{email:owner,sub:"test"},{action:"save",plan,teamChoices});
  const pending=await save();
  assert.equal(pending.status,409);
  const [{name,matches}]=pending.data.pending;
  assert.equal(name,"Avery");
  assert.equal((await save([{name,profileId:key()}])).status,409);
  assert.equal((await save([{name,profileId:matches[0].id}])).status,200);
  assert.equal((await save()).status,200);
  const members=await list({query:"Avery"});
  assert.equal(members.length,1);
  assert.deepEqual(members[0].memberships.map(m=>m.role).sort(),["Accountable owner","Lead"]);
});

test("verified personal profile survives a human merge without linking another sign-in",async t=>{
  const {db,read,call,list,run}=await setup(t);
  const [a]=await list({query:"Avery"});
  const p=await read("initiatives_create",input("Review","Taylor"));
  await read("teams_member_save",{organization,id:p.id,revision:p.revision,requestId:key(),
    member:{type:"human",name:"Avery",role:"Reviewer"},distinctProfile:true});
  const b=(await list({query:"Avery"})).find(m=>m.id!==a.id);
  await run("UPDATE workforce_profiles SET personal=1 WHERE id=?",a.id);
  const link="INSERT INTO project_signin_links(project,email,member,link_id) SELECT project,?,'Avery',? FROM plan_ids WHERE plan_uuid=?";
  await run(link,owner,key(),a.memberships[0].id);
  const preview=(target,source)=>({organization,proposal:{keepProfileId:target.id,sourceProfileIds:[source.id]}});
  assert.ok((await call("directory_merge_preview",preview(b,a))).isError);
  const args=preview(a,b);
  const {reviewVersion}=await read("directory_merge_preview",args);
  await run(link,"other@example.org",key(),p.id);
  assert.ok((await call("directory_merge_preview",args)).isError);
  assert.ok((await call("directory_merge_apply",{...args,reviewVersion,requestId:key()})).isError);
  await run("DELETE FROM project_signin_links WHERE email='other@example.org'");
  const before=(await db.prepare("SELECT * FROM project_signin_links").all()).results;
  const fresh=await read("directory_merge_preview",args);
  await read("directory_merge_apply",{...args,reviewVersion:fresh.reviewVersion,requestId:key()});
  const profiles=await list({query:"Avery"});
  assert.equal(profiles.length,1);
  assert.equal(profiles[0].personal,true);
  assert.equal(profiles[0].memberships.length,2);
  assert.deepEqual((await db.prepare("SELECT * FROM project_signin_links").all()).results,before);
});

test("a stale Team revision, title conflict or overlapping placement blocks a merge",async t=>{
  const {db,run,one,two,apply,proposal,call}=await setup(t);
  const request=await apply();
  await run("UPDATE projects SET revision=? WHERE slug=(SELECT project FROM plan_ids WHERE plan_uuid=?)",key(),one.memberships[0].id);
  assert.ok((await call("directory_merge_apply",request)).isError);
  for(const p of [one,two])await run("INSERT INTO workspace_team_titles(owner,profile_id,title) VALUES(?,?,?)",owner,p.id,p.id);
  assert.ok((await call("directory_merge_preview",{organization,proposal})).isError);
  await run("DELETE FROM workspace_team_titles");
  const extra=JSON.stringify({name:"Other",type:"agent",supervisor:"Sam"});
  await run("UPDATE projects SET document=json_insert(document,'$.team[#]',json(?)) WHERE slug=(SELECT project FROM plan_ids WHERE plan_uuid=?)",extra,one.memberships[0].id);
  await run("UPDATE workforce_members SET profile_id=? WHERE member='Other'",two.id);
  assert.ok((await call("directory_merge_preview",{organization,proposal})).isError);
  assert.equal(await db.prepare("SELECT count(*) n FROM workspace_setups").first("n"),0);
});
