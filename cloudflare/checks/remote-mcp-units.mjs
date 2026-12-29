import test from "node:test";
import assert from "node:assert/strict";
import {identityFixture} from "../identity-fixture.mjs";
import {owner,viewer} from "../mcp-fixture.mjs";
import {workspaceAction} from "../workspace.mjs";
import {unitChange} from "../remote-mcp/unit-changes.mjs";
import {ownerStore} from "../remote-mcp/owner-store.mjs";

const organization="rudi";
const create=(fields={})=>({organization,requestId:crypto.randomUUID(),name:"Pilot",type:"campaign",month:"2027-02",...fields});
const assign=(unit)=>({businessUnitId:unit.id,businessUnitRevision:unit.revision});
const edit=({id,revision,businessUnitAssignmentRevision},fields)=>({
  organization,id,revision,businessUnitAssignmentRevision,requestId:crypto.randomUUID(),...fields
});

async function setup(t){
  const {db,client,route}=await identityFixture(t);
  const {read,call,sdk}=await client();
  const env={DB:db,WORKSPACE_OWNER:owner,CLIENT:"rudi",TASK_MANAGER:"1",
    HOST:"rudi-projects.learnrudi.com",ACCESS_AUD:"pilot",WORKSPACE_AUD:"base"};
  const web=async(action,fields={})=>{
    const result=await workspaceAction(env,{email:owner,sub:"test"},{action,...fields});
    assert.ok([200,201].includes(result.status),JSON.stringify(result));
    return result.data;
  };
  const dashboard=()=>web("list",{dashboard:true});
  const list=(args={})=>read("business_units_list",{organization,...args});
  const current=id=>read("initiatives_read",{organization,id});
  assert.deepEqual(await list(),{organization,enabled:false,items:[],nextOffset:null});
  await web("configureUnits",{enabled:true,version:null});
  const {items:units}=await list();
  assert.equal(units.length,4);
  return {db,read,call,sdk,route,web,dashboard,list,current,units};
}

test("Owner MCP discovers enabled units and saves the same assignment shown in Portfolio",async t=>{
  const {db,read,call,sdk,web,dashboard,list,current,units:[a,b]}=await setup(t);
  const {tools}=await sdk.listTools();
  assert.ok(tools.find(tool=>tool.name==="business_units_list").annotations.readOnlyHint);
  const page=await list({limit:1});
  assert.deepEqual(page.items,[a]);
  assert.equal(page.nextOffset,1);
  const rest=await list({offset:page.nextOffset});
  assert.equal(rest.items[0].id,b.id);
  assert.equal(rest.nextOffset,null);
  const input=create(assign(a));
  const preview=await read("initiatives_create",{...input,preview:true});
  assert.equal(preview.businessUnitName,a.name);
  assert.equal((await dashboard()).plans.length,0);
  const {id,revision}=await read("initiatives_create",input);
  assert.equal((await read("initiatives_create",input)).duplicate,true);
  assert.ok((await call("initiatives_create",{...input,...assign(b)})).isError);
  const first=await current(id);
  assert.equal(first.businessUnitId,a.id);
  assert.equal(first.businessUnitAssignmentRevision,1);
  assert.equal(first.revision,revision);
  const {plans:[plan],units}=await dashboard();
  assert.equal(plan.unitId,a.id);
  assert.equal(plan.assignment,1);
  assert.equal((await read("initiatives_list",{organization})).items[0].businessUnitName,a.name);
  const patch=edit(first,{...assign(b),objective:"Launch"});
  assert.equal((await read("initiatives_update",{...patch,preview:true})).businessUnitId,b.id);
  assert.deepEqual(await current(id),first);
  const saved=await read("initiatives_update",patch);
  const updated=await current(id);
  assert.equal(updated.revision,saved.revision);
  assert.equal(updated.businessUnitId,b.id);
  assert.equal(updated.objective,"Launch");
  assert.equal((await read("initiatives_update",patch)).duplicate,true);
  assert.equal((await dashboard()).plans[0].assignment,2);
  // A newer dashboard selection does not change the initiative revision.
  await web("assignUnit",{id:a.id,revision:a.revision,version:units.version,slug:plan.slug,assignment:2});
  assert.ok((await call("initiatives_update",edit(updated,{...assign(b),name:"Stale"}))).isError);
  assert.equal((await current(id)).revision,updated.revision);
  await read("initiatives_update",{organization,id,revision:updated.revision,requestId:"change-brief",name:"New"});
  const kept=await current(id);
  assert.equal(kept.businessUnitId,a.id);
  assert.equal(kept.businessUnitAssignmentRevision,3);
  const document=()=>db.prepare("SELECT document FROM projects").first("document");
  const before=await document();
  await read("initiatives_update",edit(kept,{businessUnitId:null}));
  const cleared=await current(id);
  assert.equal(cleared.businessUnitId,null);
  assert.equal(cleared.businessUnitAssignmentRevision,4);
  assert.equal((await dashboard()).plans[0].unitId,null);
  await read("initiatives_update",edit(cleared,{businessUnitId:b.id}));
  assert.equal((await current(id)).businessUnitId,b.id);
  assert.equal(await document(),before);
  assert.ok(!before.includes(a.id)&&!before.includes(b.id));
  assert.equal(await db.prepare("SELECT count(*) n FROM members").first("n"),1);
  assert.equal(await db.prepare("SELECT count(*) n FROM workspace_invites").first("n"),0);
});

test("Owner MCP rejects foreign, hidden, stale and conflicting unit selections without partial saves",async t=>{
  const {db,web,list,call,read,route,current,dashboard,units:[a,b]}=await setup(t);
  const foreign=crypto.randomUUID();
  await db.prepare("INSERT INTO workspace_unit_settings VALUES(?,1,?)").bind(viewer,crypto.randomUUID()).run();
  await db.prepare("INSERT INTO workspace_units VALUES(?,?,'Other','other',1)").bind(foreign,viewer).run();
  assert.equal((await list()).items.length,4);
  for(const args of [{},{organization:route.id},{organization,limit:26},{organization,owner:viewer}])
    assert.ok((await call("business_units_list",args)).isError);
  const {version}=(await dashboard()).units;
  await web("renameUnit",{version,id:b.id,revision:b.revision,name:"New unit"});
  for(const bad of [{businessUnitId:foreign},{businessUnitId:crypto.randomUUID()},assign(b),
    {businessUnitId:null},{businessUnitRevision:1},{organization:route.id,...assign(a)}]){
    assert.ok((await call("initiatives_create",create(bad))).isError);
  }
  assert.equal((await dashboard()).plans.length,0);
  const {id}=await read("initiatives_create",create({type:"operation"}));
  const first=await current(id);
  assert.equal(first.businessUnitAssignmentRevision,0);
  for(const bad of [{businessUnitId:null},{businessUnitId:foreign},{...assign(a),status:"Paused"},
    {...assign(a),businessUnitAssignmentRevision:undefined},{...assign(a),businessUnitAssignmentRevision:2},
    {...assign(a),organization:route.id},{...assign(a),revision:"stale"}]){
    assert.ok((await call("initiatives_update",edit(first,bad))).isError,JSON.stringify(bad));
  }
  assert.deepEqual(await current(id),first);
  await read("initiatives_update",edit(first,assign(a)));
  const assigned=await current(id);
  await web("configureUnits",{version,enabled:false});
  assert.deepEqual(await list(),{organization,enabled:false,items:[],nextOffset:null});
  assert.equal((await current(id)).businessUnitId,undefined);
  assert.ok((await call("initiatives_update",edit(assigned,{businessUnitId:null}))).isError);
  assert.ok((await call("initiatives_create",create(assign(a)))).isError);
  await web("configureUnits",{version:(await dashboard()).units.version,enabled:true});
  assert.deepEqual(await current(id),assigned);
  await db.prepare("UPDATE members SET role='viewer'").run();
  assert.equal((await current(id)).businessUnitName,undefined);
  assert.ok((await call("initiatives_update",edit(assigned,{businessUnitId:null}))).isError);
  assert.equal(await db.prepare("SELECT unit_id FROM workspace_unit_plans").first("unit_id"),a.id);
});

test("Owner MCP rolls back both the initiative and unit if an assignment or receipt fails",async t=>{
  const {db,call,read,current,dashboard,units:[a,b]}=await setup(t);
  const {id}=await read("initiatives_create",create({type:"project",...assign(a)}));
  const first=await current(id);
  await db.prepare("CREATE TRIGGER deny_assignment BEFORE INSERT ON workspace_unit_plans BEGIN SELECT RAISE(ABORT,'test'); END").run();
  assert.ok((await call("initiatives_create",create(assign(b)))).isError);
  assert.equal((await dashboard()).plans.length,1);
  assert.ok((await call("initiatives_update",edit(first,{...assign(b),name:"Rollback"}))).isError);
  assert.deepEqual(await current(id),first);
  await db.prepare("DROP TRIGGER deny_assignment").run();
  await db.prepare("CREATE TRIGGER deny_receipt BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test'); END").run();
  assert.ok((await call("initiatives_update",edit(first,{...assign(b),name:"Rollback"}))).isError);
  assert.deepEqual(await current(id),first);
  assert.equal((await dashboard()).plans[0].unitId,a.id);
});

test("a dashboard write between MCP validation and the D1 batch wins without a partial brief edit",async t=>{
  const {db,web,read,current,dashboard,units:[a,b,c]}=await setup(t);
  const {id}=await read("initiatives_create",create(assign(a)));
  const first=await current(id);
  const {plans:[plan],units}=await dashboard();
  const DB={withSession:()=>({
    prepare:sql=>db.prepare(sql),
    async batch(statements){
      await web("assignUnit",{id:c.id,revision:c.revision,version:units.version,slug:plan.slug,assignment:1});
      return db.batch(statements);
    }
  })};
  const store=ownerStore({DB},{email:owner,sub:"fixture"});
  const {organization:scope,...patch}=edit(first,{...assign(b),name:"Competing edit"});
  assert.equal(scope,organization);
  assert.ok((await store.write("initiatives_update",patch)).error);
  const after=await current(id);
  assert.equal(after.businessUnitId,c.id);
  assert.equal(after.businessUnitAssignmentRevision,2);
  assert.equal(after.revision,first.revision);
  assert.equal(after.name,first.name);
  assert.equal(await db.prepare("SELECT count(*) n FROM plan_activity").first("n"),1);
});

const ref=({id,revision})=>({id,revision});
function actions({call,read}){
  const preview=proposal=>read("business_units_preview",{organization,proposal});
  const input=async proposal=>({organization,proposal,requestId:crypto.randomUUID(),reviewVersion:(await preview(proposal)).reviewVersion});
  const apply=async proposal=>read("business_units_apply",await input(proposal));
  const reject=async proposal=>assert.ok((await call("business_units_preview",{organization,proposal})).isError);
  return {preview,input,apply,reject};
}

test("owner unit changes require exact preview, scope and revision, with retries",async t=>{
  const f=await setup(t);
  const {list,call,read,route,units:[a],sdk}=f;
  const {input,apply,reject}=actions(f);
  const tools=(await sdk.listTools()).tools;
  assert.equal(tools.find(x=>x.name==="business_units_preview").annotations.readOnlyHint,true);
  assert.equal(tools.find(x=>x.name==="business_units_apply").annotations.destructiveHint,true);
  const proposal={action:"create",name:"  New   Unit "};
  for(const org of [undefined,route.id])assert.ok((await call("business_units_preview",{organization:org,proposal})).isError);
  for(const name of [" ","All business units","No business unit",a.name.toUpperCase(),"A\nB"])
    await reject({action:"create",name});
  const request=await input(proposal);
  assert.equal((await list()).items.length,4);
  const save=fields=>call("business_units_apply",{...request,...fields});
  assert.ok((await save({organization:route.id})).isError);
  assert.ok((await save({proposal:{...proposal,name:"Changed"}})).isError);
  const result=await read("business_units_apply",request);
  assert.equal(result.destination.name,"New Unit");
  assert.equal((await read("business_units_apply",request)).duplicate,true);
  assert.ok((await save({proposal:{...proposal,name:"Changed"}})).isError);
  const renamed=await apply({action:"rename",...ref(result.destination),name:"New division"});
  assert.equal(renamed.destination.revision,2);
  await reject({action:"archive",...ref(result.destination)});
  await reject({action:"delete",...ref(renamed.destination)});
  const retired=await apply({action:"archive",...ref(renamed.destination)});
  assert.equal((await list()).items.length,4);
  assert.equal((await list({archived:true})).items[0].id,retired.archived.id);
  const restored=await apply({action:"restore",...ref(retired.archived)});
  assert.equal(restored.destination.revision,4);
  assert.equal((await list({archived:true})).items.length,0);
  const again=await apply({action:"archive",...ref(restored.destination)});
  await apply({action:"delete",...ref(again.archived)});
  await reject({action:"restore",...ref(again.archived)});
  assert.equal((await list({archived:true})).items.length,0);
});

test("merge previews the complete assignment set and rolls back on conflict or receipt failure",async t=>{
  const f=await setup(t);
  const {db,read,call,current,units:[a,b],list,dashboard,web}=f;
  const {preview,input,reject}=actions(f);
  const merge={action:"merge",...ref(a),target:ref(b)};
  const {id}=await read("initiatives_create",create(assign(a)));
  const before=await current(id);
  assert.equal((await list()).items[0].assignmentCount,1);
  await reject({action:"archive",...ref(a)});
  await reject({...merge,target:ref(a)});
  await reject({...merge,target:{id:crypto.randomUUID(),revision:1}});
  const review=await preview(merge);
  assert.deepEqual(review.initiatives.map(x=>x.id),[id]);
  const stale=await input(merge);
  const {plans:[plan],units}=await dashboard();
  const move=(unit,assignment)=>web("assignUnit",{...ref(unit),assignment,slug:plan.slug,version:units.version});
  await move(b,1);
  await move(a,2);
  assert.ok((await call("business_units_apply",stale)).isError);
  const request=await input(merge);
  await db.prepare("CREATE TRIGGER reject_receipt BEFORE INSERT ON workspace_unit_receipts BEGIN SELECT RAISE(ABORT,'test'); END").run();
  assert.ok((await call("business_units_apply",request)).isError);
  assert.equal((await current(id)).businessUnitId,a.id);
  assert.equal((await list({archived:true})).items.length,0);
  await db.prepare("DROP TRIGGER reject_receipt").run();
  const result=await read("business_units_apply",request);
  assert.equal(result.affectedCount,1);
  const after=await current(id);
  assert.equal(after.businessUnitId,b.id);
  assert.equal(after.businessUnitAssignmentRevision,4);
  assert.equal(after.revision,before.revision);
  assert.equal((await dashboard()).plans[0].unitId,b.id);
  assert.equal((await list({archived:true})).items[0].id,a.id);
  assert.equal((await read("business_units_apply",request)).duplicate,true);
  assert.equal((await current(id)).businessUnitAssignmentRevision,4);
  assert.equal(await db.prepare("SELECT count(*) n FROM workspace_invites").first("n"),0);
});

test("a revoked assignment stays private and blocks cleanup even between review and commit",async t=>{
  const f=await setup(t);
  const {db,read,call,units:[a,b],list,web,dashboard}=f;
  const {input,reject}=actions(f);
  await read("initiatives_create",create(assign(a)));
  const merge={action:"merge",...ref(a),target:ref(b)};
  const DB={withSession:()=>({
    prepare:sql=>db.prepare(sql),
    async batch(statements){
      await db.prepare("UPDATE members SET enabled=0 WHERE email=?").bind(owner).run();
      return db.batch(statements);
    }
  })};
  const actor={email:owner,sub:"fixture"};
  const proposal=merge;
  const review=await unitChange({DB},actor,"business_units_preview",{proposal});
  assert.equal(review.initiatives.length,1);
  const request=await input(merge);
  await assert.rejects(unitChange({DB},actor,"business_units_apply",{
    proposal,reviewVersion:review.reviewVersion,requestId:crypto.randomUUID()
  }),/Workforce preview changed/);
  assert.equal(await db.prepare("SELECT unit_id FROM workspace_unit_plans").first("unit_id"),a.id);
  assert.equal((await list()).items[0].assignmentCount,0);
  assert.ok((await call("business_units_apply",request)).isError);
  await reject(merge);
  await reject({action:"archive",...ref(a)});
  await web("configureUnits",{version:(await dashboard()).units.version,enabled:false});
  await reject({action:"create",name:"Disabled"});
  assert.equal(await db.prepare("SELECT count(*) n FROM workspace_unit_receipts").first("n"),0);
});

test("concurrent retries produce one receipt, restore cannot replace an active name",async t=>{
  const f=await setup(t);
  const {db,read,units:[a],list}=f;
  const {input,apply,reject}=actions(f);
  const request=await input({action:"archive",...ref(a)});
  const results=await Promise.all([read("business_units_apply",request),read("business_units_apply",request)]);
  assert.equal(results.filter(x=>x.duplicate).length,1);
  assert.equal(await db.prepare("SELECT count(*) n FROM workspace_unit_receipts").first("n"),1);
  await apply({action:"create",name:a.name});
  await reject({action:"restore",...ref(results[0].archived)});
  assert.equal((await list({archived:true})).items[0].id,a.id);
});

test("RUDI owner metadata matches Portfolio for originals and filed plans without extending content access",async t=>{
  const f=await setup(t);
  const {db,read,call,current,list,dashboard,units:[unit]}=f;
  const run=(sql,...params)=>db.prepare(sql).bind(...params).run();
  await run("INSERT INTO workspace_clients VALUES('fixture',?,'Test','test',1)",owner);
  const original="pilot-1",filed="w-"+"a".repeat(64);
  const stored=JSON.stringify({name:"Demo",month:"2027-01",tasks:[],team:[],custom:"preserve"},null,2);
  for(const slug of [original,filed]){
    await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'rev',?,1)",
      slug,slug===original?"rudi":"rudi-online",stored);
    await run("INSERT INTO members VALUES(?,?,'owner',1)",slug,owner);
  }
  await run("INSERT INTO workspace_client_plans VALUES(?,?,'fixture',1)",owner,filed);
  const {items}=await read("initiatives_list",{organization});
  assert.equal(items.length,2);
  const actor={email:owner,sub:"fixture"};
  const isolated=ownerStore({DB:db,ORGANIZATION:"other"},actor);
  for(const item of items){
    const {id,revision}=item;
    const plan=await current(id);
    for(const row of [item,plan]){
      assert.equal(row.writable,false);
      assert.equal(row.canChangeStatus,true);
      assert.equal(row.canAssignBusinessUnit,true);
      assert.equal(row.businessUnitAssignmentRevision,0);
    }
    const input=edit(plan,assign(unit));
    const {organization:selected,...payload}=input;
    assert.equal(selected,organization);
    assert.ok((await isolated.write("initiatives_update",payload)).error);
    assert.equal((await isolated.read("projects_read",{id})).businessUnitId,undefined);
    for(const fields of [{name:"No"},{objective:"No"},{status:"Archived"},{businessUnitAssignmentRevision:5}]){
      assert.ok((await call("initiatives_update",{...input,...fields})).isError);
    }
    assert.ok((await call("tasks_save",{organization,id,revision,requestId:crypto.randomUUID(),
      task:{name:"No",start:"2027-01-01"}})).isError);
    assert.equal((await read("initiatives_update",{...input,preview:true})).businessUnitName,unit.name);
    assert.deepEqual(await current(id),plan);
    const saved=await read("initiatives_update",input);
    assert.ok((await read("initiatives_update",input)).duplicate);
    const status={organization,id,revision:saved.revision,requestId:crypto.randomUUID(),status:"Archived"};
    assert.ok((await call("initiatives_update",{...status,revision})).isError);
    assert.ok((await call("initiatives_update",{...status,name:"No"})).isError);
    assert.ok((await read("initiatives_update",{...status,preview:true})).preview);
    await read("initiatives_update",status);
    assert.ok((await read("initiatives_update",status)).duplicate);
    const updated=await current(id);
    assert.equal(updated.businessUnitName,unit.name);
    assert.equal(updated.businessUnitAssignmentRevision,1);
    assert.equal(updated.status,"Archived");
    const web=(await dashboard()).plans.find(p=>p.planUuid===id);
    assert.equal(web.status,updated.status);
    assert.equal(web.unitId,updated.businessUnitId);
    assert.equal(web.assignment,updated.businessUnitAssignmentRevision);
    assert.equal(await db.prepare("SELECT document FROM projects WHERE slug=?").bind(web.slug).first("document"),stored);
  }
  assert.deepEqual(items.map(i=>i.contentRestriction).sort(),["client_filed","original"]);
  const assignments=(await dashboard()).plans.filter(p=>p.unitId===unit.id);
  assert.equal(assignments.length,2);
  assert.equal((await list()).items[0].assignmentCount,assignments.length);
  const {preview,reject}=actions(f);
  const change={action:"rename",...ref(unit),name:"New"};
  assert.deepEqual((await preview(change)).initiatives.map(i=>i.id),items.map(i=>i.id).sort());
  await reject({action:"archive",...ref(unit)});
  await run("UPDATE members SET role='viewer' WHERE project=?",filed);
  assert.equal((await list()).items[0].assignmentCount,1);
  await reject(change);
  const viewerPlan=await current(items.find(i=>i.contentRestriction==="client_filed").id);
  assert.equal(viewerPlan.canChangeStatus,false);
  assert.equal(viewerPlan.canAssignBusinessUnit,false);
  assert.equal(viewerPlan.businessUnitId,undefined);
  assert.equal(viewerPlan.contentRestriction,"owner_required");
});

test("RUDI metadata rechecks ownership inside the batch and before replay",async t=>{
  const {db,read,call,dashboard,current,units:[unit]}=await setup(t);
  const {id}=await read("initiatives_create",create());
  const {plans:[{slug}]}=await dashboard();
  await db.prepare("INSERT INTO workspace_clients VALUES('fixture',?,'Test','test',1)").bind(owner).run();
  await db.prepare("INSERT INTO workspace_client_plans VALUES(?,?,'fixture',1)").bind(owner,slug).run();
  const plan=await current(id);
  const input=edit(plan,assign(unit));
  const saved=await read("initiatives_update",input);
  const DB={withSession:()=>({
    prepare:sql=>db.prepare(sql),
    async batch(statements){
      await db.prepare("UPDATE members SET enabled=0 WHERE email=?").bind(owner).run();
      return db.batch(statements);
    }
  })};
  const store=ownerStore({DB},{email:owner,sub:"fixture"});
  const status={id,revision:saved.revision,requestId:crypto.randomUUID(),status:"Archived"};
  assert.ok((await store.write("initiatives_update",status)).error);
  assert.equal(await db.prepare("SELECT revision FROM projects").first("revision"),saved.revision);
  assert.equal(await db.prepare("SELECT count(*) n FROM plan_activity").first("n"),2);
  assert.ok((await call("initiatives_update",input)).isError);
  assert.ok((await call("initiatives_update",{...status,organization,preview:true})).isError);
});
