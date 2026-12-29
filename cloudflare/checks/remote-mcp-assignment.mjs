import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {identityFixture} from "../identity-fixture.mjs";
import {ownerStore} from "../remote-mcp/owner-store.mjs";
import {owner} from "../mcp-fixture.mjs";

const key=()=>crypto.randomUUID();
const org={organization:"rudi"};
const previous="Engineer";
const role="API specialist";
const member={type:"agent",name:role};

async function setup(t){
  const {db,client,route}=await identityFixture(t,true);
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  for(const file of ["directory","workforce"]){
    for(const sql of readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8").trim().split(/;\n\n/))await run(sql);
  }
  const {read,call}=await client();
  const create=name=>read("initiatives_create",{...org,name,supervisor:name==="One"?"Avery":"Sam",month:"2027-01",type:"project",requestId:key()});
  const first=await create("One"),second=await create("Two");
  const id=first.id,info={name:previous,type:"agent",role:"Audit",skills:"SQL",supervisor:"Avery"};
  const added=await read("teams_member_save",{...org,id,revision:first.revision,requestId:key(),
    member:{...info,connectors:"Local browser · GītHub, local browser; https://invalid.example/x, token abc, a@b.co",
      context:"Unrelated details",permissions:"Internal only"}});
  const {id:profileId}=(await read("directory_list",{...org,query:previous})).items[0];
  const query={...org,section:"profiles",profileId,id};
  const change={...org,profileId,id,previous,member,requestId:key(),revision:added.revision};
  const place=()=>read("teams_member_save",{...org,id:second.id,revision:second.revision,requestId:key(),
    profileId,member:{...info,supervisor:"Sam",connectors:"Other tool"}});
  const nameAt=async()=>db.prepare("SELECT name FROM workforce_profiles WHERE id=?").bind(profileId).first("name");
  return {db,run,read,call,second,route,place,query,change,nameAt,id,profileId};
}

test("exact owner comparison keeps connector labels local and hides other fields and unsafe values",async t=>{
  const {read,call,place,query,route,second,run,id,profileId}=await setup(t);
  const view=args=>read("workforce_catalog",args);
  const proposal={kind:"capabilities",profileId,skills:[],connectors:["git"]};
  const {reviewVersion}=await read("workforce_manage_preview",{...org,proposal});
  await read("workforce_manage_apply",{...org,proposal,reviewVersion,requestId:key()});
  const row=(await view(query)).items[0];
  assert.deepEqual(row.shared,{connectors:["git"],connectorCount:1,withheld:0,duplicates:0});
  assert.equal(row.assignment.connectorCount,6);
  assert.equal(row.assignment.duplicates,1);
  assert.deepEqual(row.assignment.connectors,["Local browser","GītHub"]);
  assert.equal(row.assignment.withheld,3);
  assert.equal(row.providerAccessVerified,false);
  assert.doesNotMatch(JSON.stringify(row),/Unrelated|Internal|invalid|token|a@b/);
  assert.deepEqual((await view({...query,offset:1})).items,[]);
  for(const bad of [{id:second.id},{profileId:key()},{organization:route.id},{organization:undefined},{profileId:undefined}])
    assert.ok((await call("workforce_catalog",{...query,...bad})).isError);
  await place();
  assert.deepEqual((await view({...query,id:second.id})).items[0].assignment.connectors,["Other tool"]);
  assert.deepEqual((await view(query)).items[0].assignment.connectors,row.assignment.connectors);
  for(const result of [await view({...org,section:"profiles",profileId}),await read("teams_list",{...org,id}),
    await read("directory_list",org),await read("teams_inbox",{...org,id,name:previous})])
    assert.doesNotMatch(JSON.stringify(result),/Local browser|Other tool|Unrelated/);
  await run("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)",id);
  assert.ok((await call("workforce_catalog",query)).isError);
});

test("preview, apply and replay preserve the profile, team details and multi-person assignments",async t=>{
  const {read,call,query,change,nameAt,id,profileId,run}=await setup(t);
  const added=await read("tasks_save",{...org,id,revision:change.revision,requestId:key(),
    task:{name:"Test",start:"2027-01-05",assignee:"Avery, Engineer"}});
  const request={...change,revision:added.revision};
  assert.ok((await call("teams_member_save",change)).isError);
  const preview=await read("teams_member_save",{...request,preview:true});
  assert.deepEqual(preview.rename,{previous,profileId,name:role,tasks:1,owned:0});
  assert.equal(await nameAt(),previous);
  const result=await read("teams_member_save",request);
  assert.equal(result.duplicate,false);
  assert.equal(await nameAt(),role);
  assert.ok((await read("teams_member_save",request)).duplicate);
  assert.ok((await call("teams_member_save",{...request,member:{...member,name:"Different"}})).isError);
  const after=(await read("workforce_catalog",query)).items[0];
  assert.equal(after.member,role);
  assert.equal(after.profileId,profileId);
  assert.equal(after.revision,result.appliedRevision);
  assert.deepEqual(after.assignment.connectors,["Local browser","GītHub"]);
  const inbox=await read("teams_inbox",{...org,id,name:role});
  assert.equal(inbox.items[0].id,added.taskId);
  assert.equal(inbox.items[0].assignee,"Avery, API specialist");
  const agent=(await read("teams_list",{...org,id,memberName:role})).items[0];
  assert.equal(agent.context,"Unrelated details");
  assert.equal(agent.supervisor,"Avery");
  assert.equal(agent.skills,"SQL");
  await run("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)",id);
  assert.ok((await call("teams_member_save",request)).isError);
});

test("renames reject mixed edits, shared agents, wrong IDs, human names, collisions and portals",async t=>{
  const {call,place,route,change,nameAt}=await setup(t);
  for(const extra of [{profileId:key()},{profileId:undefined},{previous:"Avery"},{member:{...member,name:"avery"}},
    {member:{...member,role:"Changed"}},{member:{...member,type:"human"}},{organization:route.id},{organization:undefined}])
    assert.ok((await call("teams_member_save",{...change,...extra})).isError);
  await place();
  assert.ok((await call("teams_member_save",change)).isError);
  assert.equal(await nameAt(),previous);
});

test("a revoked owner during save rolls back pre-write membership changes",async t=>{
  const {db,run,id,change,nameAt}=await setup(t);
  const DB={withSession:()=>({prepare:sql=>db.prepare(sql),async batch(statements){
    await run("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)",id);
    return db.batch(statements);
  }})};
  const store=ownerStore({DB},{email:owner,sub:"test"});
  const {organization,...input}=change;
  await assert.rejects(store.write("teams_member_save",input),/Workforce preview changed/);
  assert.equal(await nameAt(),previous);
  assert.equal(await db.prepare("SELECT member FROM workforce_members WHERE profile_id=?").bind(change.profileId).first("member"),previous);
});

test("a policy on a renamed agent prevents both preview and apply without withdrawing access",async t=>{
  const {call,run,db,change,nameAt,id}=await setup(t);
  await run("INSERT INTO workforce_sources VALUES(?, 'repo','git','example/repo',1,1)",owner);
  await run("INSERT INTO workforce_policies(owner,project,source_id,member,actions,source_revision) SELECT ?,project,'repo',?,'[]',1 FROM plan_ids WHERE plan_uuid=?",owner,previous,id);
  for(const preview of [true,false])assert.ok((await call("teams_member_save",{...change,preview})).isError);
  assert.equal(await nameAt(),previous);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM workforce_policies").first("n"),1);
});
