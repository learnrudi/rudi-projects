import assert from "node:assert/strict";
import test from "node:test";
import {upgradeD1Schema} from "../schema-upgrades.mjs";
import {identityFixture} from "../identity-fixture.mjs";
import {owner} from "../mcp-fixture.mjs";
import {ownerStore} from "../remote-mcp/owner-store.mjs";
import {deliver} from "../agent-delivery.mjs";
import {digest} from "../agent-store.mjs";
import {ownerActivity} from "../agent-inbox.mjs";
import {fixture,owner as webOwner} from "../workspace-fixture.mjs";
import {seed} from "../stage-data.mjs";

const organization="rudi";
const event={source:"Codex",kind:"progress",outcomeId:"export-001",eventId:"started-001",
  summary:"Export edited locally. Verification pending.",occurredAt:Math.floor(Date.now()/1000)};
async function setup(t){
  const {db,client}=await identityFixture(t);
  const a=await client(),b=await client(owner,"second-client");
  const plan=await a.read("initiatives_create",{organization,name:"Release test",requestId:"test-release",
    supervisor:"Robin",type:"project",month:"2027-04"});
  const {id}=plan;
  const scope={organization,id};
  const slug=await db.prepare("SELECT project FROM plan_ids WHERE plan_uuid=?").bind(id).first("project");
  assert.ok((await a.call("log_activity",{...scope,event})).isError);
  await db.prepare("INSERT INTO agent_pilots VALUES(?,?,1)").bind(owner,slug).run();
  const env={DB:db,WORKSPACE_OWNER:owner,CLIENT:"rudi",ACTIVITY_HOST:"testing.example.org"};
  const review=input=>ownerActivity(env,{email:owner},input);
  return {a,b,db,env,scope,slug,plan,review};
}

test("enrolled activity respects checkpoint pins, retries and completion evidence together",async t=>{
  const {a,b,scope,plan,db}=await setup(t);
  await upgradeD1Schema(db,"rudi");
  await a.read("log_activity",{...scope,event});
  const edit={...scope,revision:plan.revision,expectedVersion:0,requestId:"change-scope",objective:"Create the export"};
  assert.ok((await a.read("initiatives_update",{...edit,preview:true})).checkpoint);
  const saved=await a.read("initiatives_update",edit);
  const current=await b.read("initiatives_read",scope);
  assert.equal(current.versionContext.latestVersion,2);
  const create={...scope,revision:saved.revision,requestId:"first-export",task:{name:"Export",start:"2027-04-01"},
    activityOutcome:event.outcomeId,expectedVersion:2};
  assert.ok((await b.call("tasks_save",{...create,expectedVersion:0})).isError);
  const first=await b.read("tasks_save",create);
  assert.equal((await a.read("tasks_save",create)).taskId,first.taskId);
  // The first task introduced the plan's first section, so the pin advanced.
  const latest=(await b.read("initiatives_read",scope)).versionContext.latestVersion;
  assert.equal(latest,3);
  const finish={...scope,revision:first.revision,requestId:"finish-export",expectedVersion:latest,
    task:{id:first.taskId,status:"Done"}};
  assert.ok((await b.call("tasks_save",finish)).isError);
  const proof={...finish,task:{...finish.task,appendNote:"Verified the exported rows."}};
  assert.ok((await b.call("tasks_save",{...proof,expectedVersion:2})).isError);
  assert.ok((await a.read("tasks_save",proof)).revision);
  assert.equal((await b.read("initiatives_read",scope)).versionContext.latestVersion,latest);
  assert.equal((await b.read("activity_list",scope)).items[0].linkedTask,first.taskId);
  assert.equal((await a.read("tasks_list",scope)).total,1);
});

test("two clients, one revision-independent activity stream and one task per request",async t=>{
  const {a,b,scope,plan}=await setup(t);
  const call={...scope,event};
  const receipt=await a.read("log_activity",call);
  assert.equal(receipt.duplicate,false);
  assert.equal((await b.read("log_activity",call)).duplicate,true);
  assert.ok((await b.call("log_activity",{...scope,event:{...event,summary:"Modified"}})).isError);
  assert.ok((await b.call("log_activity",{...scope,event:{...event,summary:"/private/text"}})).isError);
  assert.ok((await b.call("log_activity",{...scope,event:{...event,status:"Done"}})).isError);
  assert.ok((await b.call("log_activity",{...scope,event:{...event,taskId:"missing",eventId:"missing-link"}})).isError);
  assert.ok((await a.call("activity_list",{id:scope.id})).isError);
  const progress=await b.read("activity_list",scope);
  assert.equal(progress.items.length,1);
  assert.equal(progress.items[0].event.summary,event.summary);
  assert.equal((await b.read("initiatives_read",scope)).revision,plan.revision);
  const task={...scope,revision:plan.revision,task:{name:"CSV export",start:"2027-04-01"},activityOutcome:event.outcomeId};
  const unlinked={...task,requestId:"test-unlinked"};
  delete unlinked.activityOutcome;
  assert.ok((await b.call("tasks_save",unlinked)).isError);
  const first=await a.read("tasks_save",{...task,requestId:"test-task-one"});
  assert.ok(first.taskId);
  assert.ok((await b.call("tasks_save",{...task,revision:first.revision,requestId:"test-task-two"})).isError);
  assert.equal((await b.read("activity_list",scope)).items[0].linkedTask,first.taskId);
  assert.equal((await a.read("tasks_list",scope)).total,1);
  const edit={...scope,requestId:"task-proof",revision:first.revision};
  assert.ok((await a.call("tasks_save",{...edit,task:{id:first.taskId,status:"Done"}})).isError);
  const taskNote={id:first.taskId,appendNote:"Local export test passed. Release still pending."};
  const noted=await a.read("tasks_save",{...edit,task:taskNote});
  assert.ok((await b.call("tasks_save",{...edit,task:taskNote,revision:noted.revision,requestId:"task-repeat"})).isError);
});

test("private intake and review are scoped and a filing is atomic across devices",async t=>{
  const {a,b,scope,review,db,env}=await setup(t);
  await a.read("log_activity",{organization,event});
  assert.equal((await b.read("activity_list",scope)).items.length,0);
  assert.equal((await review()).groups.length,1);
  assert.ok((await ownerActivity(env,{email:"other@example.org"})).error);
  const second=await a.read("initiatives_create",{organization,name:"Second pilot",requestId:"other-project",
    supervisor:"Riley",type:"project",month:"2027-04"});
  await db.prepare("INSERT INTO agent_pilots SELECT ?,project,1 FROM plan_ids WHERE plan_uuid=?")
    .bind(owner,second.id).run();
  const selection={action:"file",id:scope.id,eventId:event.eventId};
  const results=await Promise.all([review(selection),review({...selection,id:second.id})]);
  assert.equal(results.filter(r=>r.state==="filed").length,1);
  assert.equal(results.filter(r=>r.error).length,1);
  const receipt=await b.read("log_activity",{organization,event});
  assert.equal(receipt.duplicate,true);
  assert.equal(receipt.id,results[0].error?second.id:scope.id);
  for(const id of [scope.id,second.id]){
    const report=await b.read("activity_list",{organization,id});
    assert.equal(report.items.length,id===receipt.id?1:0);
  }
  assert.equal(await db.prepare("SELECT count(*) c FROM plan_activity WHERE event_key LIKE 'agent:%'").first("c"),1);
  assert.equal(await db.prepare("SELECT count(*) c FROM projects WHERE document LIKE '%Export edited locally%'").first("c"),0);
  assert.equal((await review()).groups.length,0);
  await a.read("log_activity",{...scope,event:{...event,eventId:"suggest-01",kind:"suggestion"}});
  assert.equal((await review({action:"accept",eventId:"suggest-01"})).state,"accepted");
  const replay=await b.read("log_activity",{...scope,event:{...event,eventId:"suggest-02",kind:"suggestion"}});
  assert.equal(replay.eventId,"suggest-01");
  assert.equal((await review()).groups.length,0);
  assert.equal((await b.read("tasks_list",scope)).total,0);
  await db.prepare("UPDATE agent_pilots SET enabled=0").run();
  assert.ok((await a.call("log_activity",{organization,event})).isError);
  assert.ok((await b.call("activity_list",scope)).isError);
});

test("unattended delivery checks each device and fails closed on revocation",async t=>{
  const {env,db,slug,scope,review}=await setup(t);
  const key=await digest(crypto.randomUUID());
  await db.prepare("INSERT INTO agent_devices VALUES(?,?,?,?,?,1)").bind("machine",owner,slug,await digest(key),"sender").run();
  const send=async data=>{
    const body=JSON.stringify({organization,...data});
    const headers={"Content-Type":"application/json","Content-Length":String(body.length),Authorization:"Bearer "+key};
    return deliver(new Request("https://testing.example.org/v1/events",{method:"POST",headers,body}),env);
  };
  const input={action:"log",id:scope.id,event};
  const sent=await send(input);
  assert.equal(sent.status,200);
  const accepted=await sent.json();
  assert.equal(accepted.occurredAt,event.occurredAt);
  assert.ok(accepted.fingerprint);
  assert.equal((await send({action:"review",id:scope.id,start:1,end:event.occurredAt+1})).status,403);
  assert.equal((await (await send(input)).json()).duplicate,true);
  assert.equal((await send({...input,id:crypto.randomUUID(),event:{...event,eventId:"other-001"}})).status,403);
  assert.equal((await send({...input,event:{...event,kind:"gap"}})).status,403);
  assert.equal((await send({action:"receipt",eventId:event.eventId})).status,200);
  await db.prepare("UPDATE agent_devices SET id='another-device'").run();
  assert.equal((await send({action:"receipt",eventId:event.eventId})).status,404);
  await db.prepare("UPDATE agent_devices SET id='machine'").run();
  await db.prepare("UPDATE agent_devices SET role='reviewer'").run();
  // Review filters by server receipt time, even when delivery was delayed.
  const end=Math.floor(Date.parse(accepted.received)/1000)+1;
  const page={action:"review",id:scope.id,start:1,end};
  const data=await (await send(page)).json();
  assert.equal(data.items.at(-1).eventId,event.eventId);
  assert.ok(!JSON.stringify(data).includes(event.summary));
  assert.equal((await send({...page,id:crypto.randomUUID()})).status,403);
  assert.equal((await send(input)).status,403);
  assert.equal((await send({...input,event:{...event,eventId:"daily-gap",kind:"gap",source:"Reviewer"}})).status,200);
  assert.equal((await review()).groups[0].state,"gap");
  assert.equal((await review({action:"revoke",device:"machine"})).id,"machine");
  assert.equal((await send(page)).status,403);
  assert.equal((await send(input)).status,403);
});

test("private dashboard requires owner, membership and origin",async t=>{
  const {db,send,dispose}=await fixture(undefined,{manager:true});
  t.after(dispose);
  await seed((sql,params)=>db.prepare(sql).bind(...params).run());
  const url="/workspace/agent-activity";
  assert.equal((await send(url,"other@example.org")).status,403);
  assert.equal((await send(url,webOwner,{},"https://example.com")).status,403);
  assert.equal((await send(url,webOwner)).status,200);
  assert.equal((await (await send(url,webOwner)).json()).disabled,true);
});

test("parallel hosts preserve distinct evidence and never edit the task or calculated status",async t=>{
  const {a,b,scope,plan,db,review}=await setup(t);
  const hosts=["Codex","Claude Code","ChatGPT","Claude","Connected agent"];
  const delivered=await Promise.all(hosts.map((source,n)=>(n%2?a:b).read("log_activity",
    {...scope,event:{...event,source,eventId:"parallel-"+n,evidence:["test:export-"+n]}})));
  assert.equal(new Set(delivered.map(item=>item.eventId)).size,5);
  const first=await b.read("activity_list",{...scope,limit:3});
  const next=await a.read("activity_list",{...scope,limit:3,before:first.nextBefore});
  assert.equal(next.items.length,2);
  assert.equal(next.nextBefore,null);
  assert.equal((await a.read("initiatives_read",scope)).revision,plan.revision);
  assert.equal((await a.read("tasks_list",scope)).total,0);
  assert.equal((await review()).stats.length,5);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.ok((await a.call("activity_list",scope)).isError);
  assert.equal((await review()).disabled,true);
});

test("accepting a reconciliation gap never authorizes task creation, including previews",async t=>{
  const {a,scope,review,plan,db,slug}=await setup(t);
  const gap={...event,kind:"gap",source:"Reviewer"};
  await db.prepare("INSERT INTO agent_events(owner,event_id,outcome,actor,fingerprint,body,project,state,received) "+
    "VALUES(?,?,?,?,?,?,?,'gap',?)").bind(owner,event.eventId,event.outcomeId,"reviewer","sample",
      JSON.stringify(gap),slug,new Date().toISOString()).run();
  assert.equal((await review({action:"accept",eventId:event.eventId})).state,"accepted");
  const task={...scope,task:{name:"Review",start:"2027-04-01"},revision:plan.revision,activityOutcome:event.outcomeId};
  for(const preview of [true,false])
    assert.ok((await a.call("tasks_save",{...task,preview,requestId:"check-gap-"+preview})).isError);
  assert.equal((await a.read("tasks_list",scope)).total,0);
  assert.equal((await a.read("initiatives_read",scope)).revision,plan.revision);
});

test("an outcome cannot be relabeled with another request's real task",async t=>{
  const {a,b,scope,plan}=await setup(t);
  let revision=plan.revision;
  const ids=[];
  for(const n of [1,2]){
    const activityOutcome="outcome-"+n;
    await a.read("log_activity",{...scope,event:{...event,outcomeId:activityOutcome,eventId:"start-00"+n}});
    const draft={...scope,revision,activityOutcome,task:{name:"Request "+n,start:"2027-04-01"},requestId:"work-save-"+n};
    assert.equal((await a.read("tasks_save",{...draft,preview:true})).preview,true);
    const saved=await a.read("tasks_save",draft);
    revision=saved.revision;
    ids.push(saved.taskId);
  }
  const data={...event,eventId:"follow-up",outcomeId:"outcome-1"};
  assert.ok((await b.call("log_activity",{...scope,event:{...data,taskId:ids[1]}})).isError);
  assert.equal((await b.read("activity_list",{...scope,eventId:data.eventId})).items.length,0);
  await b.read("log_activity",{...scope,event:{...data,taskId:ids[0]}});
  assert.equal((await a.read("activity_list",{...scope,eventId:data.eventId})).items[0].linkedTask,ids[0]);
  assert.equal((await a.read("initiatives_read",scope)).revision,revision);
});

async function outcomeRequest(a,scope,revision,n){
  const activityOutcome="verified-request-"+n;
  await a.read("log_activity",{...scope,event:{...event,outcomeId:activityOutcome,eventId:"started-work-"+n}});
  return {...scope,activityOutcome,revision,task:{name:"Work "+n,start:"2027-04-01"},requestId:"claim-work-"+n};
}

test("current organization access gates activity task previews, commits, edits and retries",async t=>{
  const {a,b,db,scope,slug,plan}=await setup(t);
  const disable=enabled=>db.prepare("UPDATE organization_accounts SET enabled=? WHERE organization='rudi' AND email=?")
    .bind(enabled,owner).run();
  const request=await outcomeRequest(a,scope,plan.revision,1);
  const snapshot=async()=>db.prepare("SELECT document,revision,(SELECT count(*) FROM plan_activity WHERE project=?) receipts FROM projects WHERE slug=?")
    .bind(slug,slug).first();
  const original=await snapshot();
  const denied=async input=>Boolean((await b.call("tasks_save",input)).isError);
  assert.ok((await b.read("tasks_save",{...request,preview:true})).preview);
  await disable(0);
  assert.ok((await a.call("activity_list",scope)).isError);
  assert.ok((await a.call("log_activity",{...scope,event})).isError);
  assert.deepEqual([await denied({...request,preview:true}),await denied(request)],[true,true]);
  assert.deepEqual(await snapshot(),original);
  await disable(1);
  const saved=await b.read("tasks_save",request);
  assert.ok(saved.taskId);
  const note={...scope,revision:saved.revision,requestId:"new-progress",task:{id:saved.taskId,appendNote:"Checked a synthetic result."}};
  const once=await snapshot();
  await disable(0);
  for(const input of [request,{...note,preview:true},note])assert.ok(await denied(input));
  await disable(1);
  await db.prepare("UPDATE agent_pilots SET enabled=0 WHERE project=?").bind(slug).run();
  assert.ok(await denied(request));
  await db.prepare("UPDATE agent_pilots SET enabled=1 WHERE project=?").bind(slug).run();
  const retry=await a.read("tasks_save",request);
  assert.ok(retry.duplicate);
  assert.equal(retry.taskId,saved.taskId);
  assert.equal(retry.appliedRevision,saved.revision);
  assert.deepEqual(await snapshot(),once);
  await db.prepare("DELETE FROM organization_accounts WHERE organization='rudi' AND email=?").bind(owner).run();
  assert.ok(await denied(request));
  assert.ok(await denied({...note,preview:true}));
  assert.ok(await denied(note));
  assert.deepEqual(await snapshot(),once);
});

test("enrollment just before completion cannot skip the evidence requirement",async t=>{
  const {a,scope,db,plan,slug}=await setup(t);
  const saved=await a.read("tasks_save",await outcomeRequest(a,scope,plan.revision,1));
  const enroll=value=>db.prepare("UPDATE agent_pilots SET enabled=? WHERE project=?").bind(value,slug).run();
  await enroll(0);
  let attempted=false;
  const DB={withSession:()=>({prepare:sql=>db.prepare(sql),async batch(statements){
    attempted=true;
    await enroll(1);
    return db.batch(statements);
  }})};
  const args={id:scope.id,revision:saved.revision,requestId:"completion-race",task:{id:saved.taskId,status:"Done"}};
  const before=()=>db.prepare("SELECT revision,document,(SELECT count(*) FROM plan_activity WHERE project=?) receipts FROM projects WHERE slug=?")
    .bind(slug,slug).first();
  const initial=await before();
  const result=await ownerStore({DB},{email:owner,sub:"test"}).write("tasks_save",args);
  assert.equal(attempted,true);
  assert.ok(result.error);
  assert.deepEqual(await before(),initial);
  assert.ok((await a.call("tasks_save",{organization,...args})).isError);
});

test("a suspension immediately before the write batch leaves no outcome claim or task",async t=>{
  const {a,scope,db,plan,slug}=await setup(t);
  const {organization:org,...args}=await outcomeRequest(a,scope,plan.revision,1);
  let attempted=false;
  const DB={withSession:()=>({prepare:sql=>db.prepare(sql),async batch(statements){
    attempted=true;
    await db.prepare("UPDATE organization_accounts SET enabled=0 WHERE organization=? AND email=?").bind(org,owner).run();
    return db.batch(statements);
  }})};
  const store=ownerStore({DB},{email:owner,sub:"test"});
  const result=await store.write("tasks_save",args);
  assert.equal(attempted,true);
  assert.ok(result.error);
  assert.equal(await db.prepare("SELECT revision FROM projects WHERE slug=?").bind(slug).first("revision"),plan.revision);
  assert.equal(await db.prepare("SELECT count(*) n FROM plan_activity WHERE project=? AND details->>'$.createdFor'=?")
    .bind(slug,args.activityOutcome).first("n"),0);
});

test("retired targets reject new suggestions, retries and group acceptance but allow dismissal",async t=>{
  const {a,scope,review,db,plan,slug}=await setup(t);
  const one=await a.read("tasks_save",await outcomeRequest(a,scope,plan.revision,1));
  const suggestion={...event,kind:"suggestion",eventId:"prior-idea",taskId:one.taskId};
  await a.read("log_activity",{...scope,event:suggestion});
  await a.read("log_activity",{...scope,event:{...suggestion,eventId:"group-idea",taskId:undefined}});
  await db.prepare("UPDATE projects SET document=json_set(document,'$.tasks[0].retired',json(?)) WHERE slug=?")
    .bind(JSON.stringify({reason:"Finished",by:"Robin",at:new Date().toISOString()}),slug).run();
  for(const eventId of ["prior-idea","later-idea"]){
    assert.ok((await a.call("log_activity",{...scope,event:{...suggestion,eventId}})).isError);
  }
  const eventId="prior-idea";
  assert.ok((await review({action:"accept",eventId})).error);
  assert.ok((await review({action:"accept",eventId:"group-idea",eventIds:["group-idea",eventId]})).error);
  assert.equal((await review({action:"dismiss",eventId})).state,"dismissed");
  assert.equal((await review({action:"accept",eventId:"group-idea"})).state,"accepted");
});

test("suggestion retries distinguish absent, missing and different task references",async t=>{
  const {a,b,scope,review,db,plan,slug}=await setup(t);
  const one=await a.read("tasks_save",await outcomeRequest(a,scope,plan.revision,1));
  const two=await b.read("tasks_save",await outcomeRequest(b,scope,one.revision,2));
  const suggestion={...event,kind:"suggestion",eventId:"first-idea",taskId:one.taskId};
  const submit=(eventId,taskId)=>b.read("log_activity",{...scope,event:{...suggestion,eventId,taskId}});
  await a.read("log_activity",{...scope,event:suggestion});
  assert.equal((await submit("first-idea",one.taskId)).duplicate,true);
  assert.ok((await b.call("log_activity",{...scope,event:{...suggestion,taskId:two.taskId}})).isError);
  assert.equal((await review({action:"dismiss",eventId:"first-idea"})).state,"dismissed");
  const retry=await submit("retry-idea",one.taskId);
  assert.equal(retry.eventId,"first-idea");
  assert.equal(retry.duplicate,true);
  assert.ok((await a.call("log_activity",{...scope,event:{...suggestion,taskId:"nonexistent",eventId:"invalid-task"}})).isError);
  const second=await submit("other-task",two.taskId);
  assert.equal(second.eventId,"other-task");
  assert.equal(second.duplicate,false);
  assert.equal((await submit("no-task-1",undefined)).eventId,"no-task-1");
  assert.equal((await submit("no-task-2",undefined)).eventId,"no-task-1");
  assert.equal((await review({action:"accept",eventId:"other-task"})).state,"accepted");
  assert.equal((await submit("accepted-retry",two.taskId)).eventId,"other-task");
  const {results}=await db.prepare("SELECT event_id,body->>'$.taskId' task FROM agent_events WHERE project=? AND outcome=? ORDER BY seq")
    .bind(slug,event.outcomeId).all();
  assert.deepEqual(results,[{event_id:"first-idea",task:one.taskId},{event_id:"other-task",task:two.taskId},{event_id:"no-task-1",task:null}]);
  assert.equal((await a.read("initiatives_read",scope)).revision,two.revision);
  // An earlier suggestion receipt cannot validate a task that no longer exists.
  await db.prepare("UPDATE projects SET document=json_set(document,'$.tasks',json('[]')) WHERE slug=?").bind(slug).run();
  for(const eventId of ["first-idea","removed-task"])
    assert.ok((await a.call("log_activity",{...scope,event:{...suggestion,eventId}})).isError);
});

test("pilot revocation blocks an unclaimed outcome before preview and inside the save batch",async t=>{
  const {a,b,scope,db,plan,slug}=await setup(t);
  const request=await outcomeRequest(a,scope,plan.revision,1);
  const setPilot=value=>db.prepare("UPDATE agent_pilots SET enabled=? WHERE project=?").bind(value,slug).run();
  await setPilot(0);
  for(const preview of [true,false])assert.ok((await a.call("tasks_save",{...request,preview})).isError);
  await setPilot(1);
  assert.ok((await b.read("tasks_save",{...request,preview:true})).preview);
  let attempted=false;
  const DB={withSession:()=>({prepare:sql=>db.prepare(sql),async batch(statements){
    attempted=true;
    await setPilot(0);
    return db.batch(statements);
  }})};
  const {organization:ignored,...args}=request;
  const result=await ownerStore({DB},{email:owner,sub:"test"}).write("tasks_save",args);
  assert.equal(attempted,true);
  assert.ok(result.error);
  assert.equal(await db.prepare("SELECT revision FROM projects WHERE slug=?").bind(slug).first("revision"),plan.revision);
  assert.equal(await db.prepare("SELECT count(*) n FROM plan_activity WHERE project=? AND details->>'$.createdFor'=?")
    .bind(slug,args.activityOutcome).first("n"),0);
  await setPilot(1);
  const saved=await b.read("tasks_save",request);
  assert.ok(saved.taskId);
  assert.equal((await a.read("tasks_save",request)).duplicate,true);
  assert.equal((await a.read("tasks_list",scope)).total,1);
});
