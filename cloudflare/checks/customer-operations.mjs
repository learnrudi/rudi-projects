import test from "node:test";
import {existsSync} from "node:fs";
import assert from "node:assert/strict";
import {operationBrowser} from "../operation-browser.mjs";
import {destinations} from "../remote-mcp/destinations.mjs";
import {operationRequest} from "../operation-store.mjs";
import {customerOperations,path,slug} from "../customer-operation-fixture.mjs";
import {issuer,owner,viewer} from "../mcp-fixture.mjs";
import {holdKey} from "../recovery-gate.mjs";
import {inventory} from "../recovery-files.mjs";

test("the Operations view serves only one enrolled owner and rejects other routes and identities",async t=>{
  const {stores:[a,b]}=await customerOperations(t);
  const page=await a.send();
  assert.equal(page.status,200);
  const html=await page.text();
  assert.ok(html.includes("Desk A")&&html.includes('data-operation-owner="true"'));
  assert.ok(!html.includes("Desk B")&&!html.includes("private notes outside"));
  const baseline=JSON.parse(html.match(/id="baseline">([^<]+)<\/script>/)[1]).plan;
  assert.deepEqual(baseline.team.map(m=>m.name),["Avery","Operations Manager"]);
  assert.ok(baseline.team.every(m=>!m.role&&!m.supervisor&&!m.permissions&&!m.context));
  assert.ok(!html.includes("Private owner background"));
  await a.tick();
  assert.equal((await a.bucket.list()).objects.length,0);
  const read={name:"runs_list",args:{}};
  assert.equal((await a.send(read)).status,200);
  for(const options of [{email:viewer},{claims:{sub:"other"}},{claims:{aud:[b.organization]}},
    {claims:{aud:["remote"]}},{url:b.origin},{from:b.origin},{type:"text/plain"},
    {endpoint:path},{endpoint:path+"/workflows?organization=other"},{endpoint:"/workspace/api"},
    {endpoint:path.replace("/workspace/","/shared/")+"/workflows"}])
    assert.ok([401,403,404,405].includes((await a.send(read,options)).status),JSON.stringify(options));
  for(const body of [{...read,organization:b.organization},{...read,args:{id:b.id}},
    {name:"operations_discover",args:{}},{name:"operations_context",args:{}},
    {name:"runs_update",args:{action:"promote"}}])assert.ok((await a.send(body)).status>=400);
  await a.bucket.put(holdKey,crypto.randomUUID());
  assert.equal((await a.send(read)).status,503);
  assert.equal((await b.send(read)).status,200);
});

// Run the same boundary test before and after adding the RUDI-only activity schema.
// A combined build must exercise the real tools, not pass on "unknown tool".
test("one owner cannot use a customer Operation as a RUDI activity channel",async t=>{
  const {stores:[a,b],base,client}=await customerOperations(t);
  const activity=existsSync(new URL("../agent-activity.sql",import.meta.url));
  const db=await base(activity);
  const {sdk,read,call}=await client();
  const tools=(await sdk.listTools()).tools;
  for(const name of ["activity_list","log_activity"])
    assert.equal(tools.some(tool=>tool.name===name),activity);
  const rudi={organization:"rudi",id:a.id};
  const event={source:"Codex",kind:"progress",outcomeId:"request-001",eventId:"evidence-001",
    summary:"Private base evidence",occurredAt:Math.floor(Date.now()/1000)};
  const task={revision:a.revision,requestId:"task-request",activityOutcome:event.outcomeId,
    task:{name:"Follow up",start:"2027-01-04"}};
  const snapshot=store=>store.prepare("SELECT document,revision FROM projects").first();
  const original=await Promise.all([db,a.db,b.db].map(snapshot));
  if(activity){
    assert.equal((await read("log_activity",{...rudi,event})).duplicate,false);
    assert.ok((await read("tasks_save",{...rudi,...task,preview:true})).preview);
  }
  await start(a,read,"Customer run");
  assert.equal((await read("runs_list",rudi)).total,0);
  assert.equal((await read("runs_list",target(a))).total,1);
  for(const body of [undefined,{action:"accept",eventId:event.eventId}])
    assert.equal((await a.send(body,{endpoint:"/workspace/agent-activity"})).status,404);
  for(const name of ["activity_list","log_activity","tasks_save"])
    await browser(a,name,{...rudi,event},403);
  for(const revoked of [false,true]){
    if(revoked)await a.db.prepare("UPDATE workspace_owners SET enabled=0").run();
    if(activity){
      assert.ok((await call("activity_list",target(a))).isError);
      assert.ok((await call("log_activity",{...target(a),event})).isError);
      const items=(await read("activity_list",rudi)).items;
      assert.deepEqual(items.map(i=>i.event.summary),[event.summary]);
    }
    for(const preview of [true,false])
      assert.ok((await call("tasks_save",{...target(a),...task,preview})).isError);
  }
  assert.ok((await call("runs_list",target(a))).isError);
  assert.equal((await read("runs_list",target(b))).total,0);
  assert.deepEqual(await Promise.all([db,a.db,b.db].map(snapshot)),original);
  for(const store of [a,b]){
    assert.equal((await store.bucket.list()).objects.length,0);
    assert.equal(await store.db.prepare("SELECT count(*) FROM sqlite_schema WHERE name LIKE 'agent_%'").first("count(*)"),0);
  }
});

const workflow={name:"Screening",trigger:"Request",inputLabel:"Reference",steps:[
  {key:"check",assignee:"Operations Manager",name:"Verify",instruction:"Check the source",output:"Evidence"},
  {key:"review",assignee:"Avery",kind:"decision",name:"Review",instruction:"Decide",output:"Decision",needs:["check"]}
]};
const target=({id,organization})=>({id,organization});
const save=({revision})=>({workflow,revision,requestId:"same-save"});
const count=db=>db.prepare("SELECT count(*) AS n FROM operation_records").first("n");
async function browser(store,name,args,status=200){
  const response=await store.send({name,args});
  const data=await response.text();
  assert.equal(response.status,status,data.slice(0,160));
  if(status===200)return JSON.parse(data);
}
async function start(store,read,label){
  const base=target(store);
  const created=await read("workflows_save",{...base,...save(store)});
  const args={revision:store.revision,workflowId:created.workflow.id,version:1,input:label,requestId:"same-start"};
  const {run}=await browser(store,"runs_start",args);
  return {runId:run.id,args};
}

test("two owner stores isolate D1 history and R2 results across browser and Owner MCP",async t=>{
  const {stores,client}=await customerOperations(t);
  const {read,call}=await client();
  const ids=[];
  for(const [index,store] of stores.entries()){
    const other=stores[1-index],base=target(store),label="Request "+index;
    assert.equal(store.id,other.id);
    assert.equal(store.revision,other.revision);
    assert.equal((await read("runs_list",base)).total,0);
    const {runId,args}=await start(store,read,label);
    ids.push(runId);
    assert.equal((await browser(store,"runs_start",args)).duplicate,true);
    await browser(other,"runs_read",{runId},409);
    assert.ok((await call("runs_read",{...target(other),runId})).isError);
    const update=(version,action,extra={})=>({runId,revision:store.revision,requestId:"update-"+version,version,action,...extra});
    const pause=update(1,"pause");
    await read("runs_update",{...base,...pause});
    assert.equal((await read("runs_update",{...base,...pause})).duplicate,true);
    await browser(store,"runs_start",args,409);
    await browser(store,"runs_update",update(1,"pause",{requestId:"stale-run"}),409);
    await browser(store,"runs_update",update(2,"resume"));
    assert.ok((await call("runs_update",{...base,...pause})).isError);
    const stepKey="check";
    await browser(store,"runs_update",update(3,"block",{stepKey,result:"Missing evidence"}));
    await read("runs_update",{...base,...update(4,"retry",{stepKey})});
    const claim=await read("runs_update",{...base,...update(5,"claim",{stepKey})});
    const result="Evidence "+index;
    await browser(store,"runs_update",update(6,"submit",{stepKey,result,claim:claim.run.steps[0].claim}));
    const decision=update(7,"review",{stepKey:"review",result:"Approved "+index});
    assert.ok((await call("runs_update",{...base,...decision})).isError);
    await store.db.prepare("UPDATE project_signin_links SET member='Someone else'").run();
    await browser(store,"runs_update",decision,409);
    await store.db.prepare("UPDATE project_signin_links SET member='Avery'").run();
    await browser(store,"runs_update",decision);
    assert.equal((await browser(store,"runs_update",decision)).duplicate,true);
    await store.db.prepare("DELETE FROM project_signin_links").run();
    await browser(store,"runs_update",decision,409);
    await browser(store,"runs_update",update(8,"resume"),409);
    const reopened=await read("runs_read",{...base,runId});
    assert.equal(reopened.run.status,"Completed");
    assert.deepEqual(reopened.run.steps.map(s=>s.result),[result,decision.result]);
    assert.deepEqual(reopened.run.history.map(h=>h.action),["start","pause","resume","block","retry","claim","submit","review"]);
    assert.equal(await count(store.db),9);
    const files=(await store.bucket.list()).objects;
    assert.equal(files.length,2);
    for(const {key} of files){
      assert.ok(key.includes("/"+runId+"/"));
      assert.equal(await other.bucket.get(key),null);
    }
  }
  for(const [i,store] of stores.entries()){
    assert.equal((await browser(store,"runs_list",{})).total,1);
    assert.equal((await browser(store,"runs_read",{runId:ids[i]})).run.input,"Request "+i);
    assert.equal((await store.db.prepare("SELECT count(*) AS n FROM operation_records WHERE record=?")
      .bind(ids[1-i]).first("n")),0);
  }
});

test("version checks and revocation apply to new writes and retries on both surfaces",async t=>{
  const {stores:[a,b],client}=await customerOperations(t);
  const {read,call}=await client(),base=target(a);
  const {args}=await start(a,read,"Sample");
  const change={...save(a),workflowId:args.workflowId,version:1,requestId:"edit-definition"};
  await browser(a,"workflows_save",change);
  assert.equal((await browser(a,"workflows_save",change)).duplicate,true);
  await browser(a,"runs_start",args,409);
  assert.ok((await call("workflows_save",{...base,...save(a)})).isError);
  assert.ok((await call("runs_start",{...base,...args,requestId:"stale-workflow"})).isError);
  await a.db.prepare("UPDATE projects SET revision='changed'").run();
  await browser(a,"workflows_save",change,409);
  await a.db.prepare("UPDATE projects SET revision=?").bind(a.revision).run();
  const latestSave={...base,...change,requestId:"mcp-current",version:2};
  await read("workflows_save",latestSave);
  assert.equal((await read("workflows_save",latestSave)).duplicate,true);
  const next={...args,version:4,requestId:"second-start"};
  const current={...change,requestId:"browser-current",version:3};
  await browser(a,"workflows_save",current);
  assert.equal((await browser(a,"workflows_save",current)).duplicate,true);
  const blocked=async()=>{
    assert.equal((await a.send()).status,403);
    assert.ok((await a.send({name:"workflows_save",args:current})).status>=400);
    assert.ok((await a.send({name:"runs_start",args:next})).status>=400);
    assert.ok((await call("workflows_save",latestSave)).isError);
    assert.ok((await call("runs_start",{...base,...next})).isError);
    assert.equal(await count(a.db),5);
  };
  for(const role of ["contributor","viewer"]){
    await a.db.prepare("UPDATE members SET role=?").bind(role).run();
    await blocked();
  }
  await a.db.prepare("UPDATE members SET role='owner',enabled=0").run();
  await blocked();
  await a.db.prepare("UPDATE members SET enabled=1").run();
  await a.db.prepare("UPDATE projects SET client='portal'").run();
  await blocked();
  await a.db.prepare("UPDATE projects SET client='rudi-online'").run();
  await a.db.prepare("INSERT INTO workspace_clients VALUES('example',?,'Test','test',1)").bind(owner).run();
  await a.db.prepare("INSERT INTO workspace_client_plans VALUES(?,?,'example',1)").bind(owner,slug).run();
  await blocked();
  await a.db.prepare("UPDATE workspace_client_plans SET client_id=NULL").run();
  assert.equal((await a.send()).status,200);
  for(const field of ["can_create","enabled"]){
    await a.db.prepare("UPDATE workspace_owners SET "+field+"=0").run();
    await blocked();
    await a.db.prepare("UPDATE workspace_owners SET "+field+"=1").run();
  }
  assert.equal((await read("runs_list",target(b))).total,0);
  assert.equal((await read("runs_list",base)).total,1);
});

test("incomplete or mixed browser enrollment never falls through to another workspace",async()=>{
  const origin="https://ops-a.learnrudi.com";
  const route={origin,id:crypto.randomUUID(),name:"Desk",binding:"ORG_A"};
  const env={HOST:new URL(origin).host,CUSTOMER_OPERATIONS:"v1",OPERATIONS_AUD:"owner",
    ACCESS_ISSUER:issuer,MCP_WORKSPACES:JSON.stringify([route])};
  for(const patch of [{HOST:"workspace.learnrudi.com"},{OPERATIONS_AUD:""},{CUSTOMER_OPERATIONS:"other"},
    {MCP_PORTAL:"{}"},{SHARED_AUD:"owner"},{DB:{}},{PORTAL_FILES:{}},{STAGE_SAMPLE:"yes"},
    {MCP_WORKSPACES:"{"},{MCP_WORKSPACES:JSON.stringify([route,route])},{MCP_WORKSPACES:"[]"}]){
    const response=await operationBrowser(new Request(origin+path),{...env,...patch},{reply:code=>code});
    assert.equal(response,404);
  }
});

test("a grant changed between storing evidence and committing the run blocks publication",async t=>{
  const {stores:[a,b],client}=await customerOperations(t);
  const {read}=await client();
  const {runId}=await start(a,read,"Example");
  const args={runId,revision:a.revision,stepKey:"check"};
  const claimed=await browser(a,"runs_update",{...args,version:1,action:"claim",requestId:"claim-evidence"});
  const route={id:a.organization,name:"Desk",origin:a.origin,binding:"ORG_A"};
  let uploadedKey;
  const files={
    get:key=>a.bucket.get(key),
    async put(key,bytes){
      await a.bucket.put(key,bytes);
      uploadedKey=key;
      await a.db.prepare("UPDATE workspace_owners SET revision='replaced'").run();
    }
  };
  const [selected]=await destinations({MCP_WORKSPACES:JSON.stringify([route]),ACCESS_ISSUER:issuer,
    ORG_A_DB:a.db,ORG_A_FILES:files},{email:owner,sub:"user"});
  const submit={...args,action:"submit",requestId:"submit-evidence",version:2,
    claim:claimed.run.steps[0].claim,result:"Uncommitted evidence"};
  await assert.rejects(selected.run((env,actor)=>operationRequest(env,actor,"runs_update",submit,slug)),
    /Owner authorization changed/);
  assert.equal(await count(a.db),3);
  const {run}=await browser(a,"runs_read",{runId});
  assert.equal(run.version,2);
  assert.equal(run.steps[0].result,undefined);
  assert.ok(uploadedKey);
  const referenced=async()=>{
    const snapshot=await inventory(async sql=>(await a.db.prepare(sql).all()).results);
    return snapshot.files.some(file=>file.key===uploadedKey);
  };
  assert.equal(await referenced(),false);
  assert.equal(await (await a.bucket.get(uploadedKey)).text(),submit.result);
  assert.equal((await b.bucket.list()).objects.length,0);

  // A fresh, authorized retry can commit the same key after a failed publication.
  await browser(a,"runs_update",submit);
  assert.equal(await referenced(),true);
  assert.deepEqual((await a.bucket.list()).objects.map(o=>o.key),[uploadedKey]);
  assert.equal((await browser(a,"runs_read",{runId})).run.steps[0].result,submit.result);
  assert.equal((await b.bucket.list()).objects.length,0);
});

test("identical workflow and run IDs resolve only the selected organization's evidence",async t=>{
  const {stores:[a,b],client}=await customerOperations(t);
  const {read}=await client();
  const {runId}=await start(a,read,"Shared reference");
  // Simulate importing the same initial definition and run into both stores.
  const {results}=await a.db.prepare("SELECT * FROM operation_records ORDER BY rowid").all();
  assert.equal(results.length,2);
  for(const row of results){
    await b.db.prepare("INSERT INTO operation_records(project,record,kind,version,document,actor,request_key,fingerprint,action) VALUES(?,?,?,?,?,?,?,?,?)")
      .bind(slug,row.record,row.kind,row.version,row.document,row.actor,row.request_key,row.fingerprint,row.action).run();
  }
  const update={revision:a.revision,stepKey:"check",runId,version:1,action:"claim",requestId:"claim-shared"};
  const claims=[];
  for(const store of [a,b])claims.push((await browser(store,"runs_update",update)).run.steps[0].claim);
  assert.notEqual(claims[0],claims[1]);
  const submit={...update,version:2,action:"submit",requestId:"submit-shared"};
  await browser(b,"runs_update",{...submit,claim:claims[0],result:"Foreign claim"},409);
  for(const [i,store] of [a,b].entries()){
    await read("runs_update",{...target(store),...submit,claim:claims[i],result:"Result "+i});
  }
  for(const [i,store] of [a,b].entries()){
    const result="Result "+i;
    assert.equal((await browser(store,"runs_read",{runId})).run.steps[0].result,result);
    assert.equal((await read("runs_read",{...target(store),runId})).run.steps[0].result,result);
    const files=(await store.bucket.list()).objects;
    assert.equal(files.length,1);
    assert.equal(await (await store.bucket.get(files[0].key)).text(),result);
  }
  const [{key}]=(await a.bucket.list()).objects;
  await a.bucket.put(key,"Wrong result");
  await browser(a,"runs_read",{runId},503);
  assert.equal((await browser(b,"runs_read",{runId})).run.steps[0].result,"Result 1");
});
