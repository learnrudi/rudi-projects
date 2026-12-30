import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fixture,owner,issuer,viewer} from "../mcp-fixture.mjs";

const key=()=>crypto.randomUUID();
const base={month:"2027-04",supervisor:"lead"};
const task={key:"budget",name:"Approve budget",start:"2027-04-05",assignee:"Avery",criteria:"Signed estimate"};
const step={key:"screen",assignee:"Analyst",name:"Screen",instruction:"Check zoning",output:"Assessment"};
const definition={name:"Assess property",trigger:"New address",inputLabel:"Address",steps:[step,
  {key:"review",kind:"decision",name:"Review",needs:["screen"],assignee:"Avery",instruction:"Review assessment",output:"Decision"}]};
function proposal(){
  const profiles=[{key:"lead",name:"Avery",type:"human"},{key:"analyst",name:"Analyst",type:"agent",source:"requested"}];
  const initiatives=["Acquisitions","Development","Investor Relations"].flatMap((unit,i)=>[
    {...base,key:"op"+i,type:"operation",name:unit+" desk",unit,source:"requested",objective:"Review opportunities",
      members:[{profile:"analyst",supervisor:"lead",role:"Underwrite "+unit,responsibilities:"Document findings"}],
      workflows:[{definition,timing:{cadence:"Weekly",timeZone:"America/New_York"}}]},
    {...base,key:"p"+i,name:"Set up "+unit,type:"project",unit,supports:["op"+i],source:"recommended",reason:"Prepare intake",
      tasks:i===0?[task]:[{...task,key:"report",name:"Report",requires:[{initiative:"p0",task:"budget"}]},
        {...task,key:"draft",parent:"report",name:"Draft",comment:"Use the template"}],
      documents:[{key:"template",title:"Review template",url:"https://example.org/form",tasks:[i===0?"budget":"draft"]}],
      deliverables:[{key:"checklist",name:"Checklist",owner:"Avery",criteria:"Owner review"}]}]);
  return {profiles,initiatives,enableUnits:true,selected:initiatives.map(i=>i.key)};
}

async function setup(t){
  const routes=["A","B"].map(k=>({id:key(),name:"Company "+k,origin:"https://company-"+k.toLowerCase()+".learnrudi.com",binding:"ORG_"+k}));
  const f=await fixture(t,"owner",{MCP_WORKSPACES:JSON.stringify(routes)});
  const stores=[];
  for(const route of routes){
    const db=await f.mf.getD1Database(route.binding+"_DB");
    stores.push(db);
    for(const file of ["schema","workspace","manager","activity","directory"]){
      const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
      for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
    }
    await db.prepare("INSERT INTO workspace_owners VALUES(?,?,?,?,1,1,?)").bind(route.id,issuer,"user",owner,key()).run();
  }
  const organization=routes[0].id;
  const {call,read}=await f.client(owner,"codex-fixture");
  const preview=async (proposal,org=organization)=>{
    const input={organization:org,proposal};
    const result=await read("workforce_preview",input);
    return {...input,requestId:key(),reviewVersion:result.reviewVersion};
  };
  return {...f,routes,organization,call,read,preview,db:stores[0],other:stores[1]};
}

const count=(db,table)=>db.prepare("SELECT count(*) AS n FROM "+table).first("n");
test("Owner reviews, revises, saves selectively and recovers in another client without crossing organizations",async t=>{
  const {db,other,organization,routes,client,read,call,preview}=await setup(t);
  const plan=proposal();
  assert.equal((await read("workspace_organizations")).organizations.length,3);
  assert.ok((await call("initiatives_list")).isError);
  const all=await preview(plan);
  for(const table of ["projects","workforce_profiles","workspace_unit_settings","operation_records","workspace_setups"])
    assert.equal(await count(db,table),0);
  assert.ok((await call("workforce_apply",{...all,organization:routes[1].id})).isError);
  plan.selected=plan.selected.slice(0,4);
  assert.ok((await call("workforce_apply",all)).isError);
  const input=await preview(plan);
  const saved=await read("workforce_apply",input);
  assert.deepEqual(saved.deferred,["op2","p2"]);
  assert.equal(saved.items.length,4);
  assert.equal(saved.items[0].profiles[1].id,saved.items[2].profiles[1].id);
  assert.equal(await count(db,"workspace_support"),2);
  assert.equal(await count(db,"workspace_units"),2);
  assert.equal(await count(other,"projects"),0);
  assert.equal((await read("workforce_apply",input)).duplicate,true);
  const second=await client(owner,"claude-fixture");
  assert.deepEqual(await second.read("workforce_status",{organization,requestId:input.requestId}),saved);
  assert.equal((await second.read("workforce_status",{organization:routes[1].id,requestId:input.requestId})).state,"not_found");
  const [operation,project,,report]=saved.items;
  assert.ok(operation.url.startsWith(routes[0].origin+"/workspace/plans/"));
  const args={organization,id:operation.id};
  assert.equal((await second.read("operations_context",args)).manager,"Operations Manager");
  assert.equal((await second.read("runs_list",args)).total,0);
  const workflows=await second.read("workflows_list",args);
  assert.equal(workflows.total,1);
  const timing={cadence:"Weekly",timeZone:"America/New_York",enabled:false};
  assert.deepEqual(workflows.items[0].timing,timing);
  const edited=await second.read("workflows_save",{...args,requestId:key(),revision:operation.revision,
    workflowId:operation.workflows[0].id,version:1,workflow:{...definition,trigger:"Owner submission"}});
  assert.deepEqual(edited.workflow.timing,timing);
  assert.equal((await second.read("runs_list",args)).total,0);
  assert.equal((await second.read("directory_list",{organization,query:"Analyst"})).items[0].memberships.length,2);
  const linked=await second.read("initiatives_read",{organization,id:project.id});
  assert.equal(linked.supports[0].id,operation.id);
  assert.equal(linked.deliverables[0].criteria,"Owner review");
  const docs=await second.read("documents_list",{organization,id:report.id,taskId:"draft"});
  assert.equal(docs.items[0].id,"template");
  const child=()=>second.read("tasks_list",{organization,id:report.id,taskId:"draft"}).then(r=>r.items[0]);
  assert.equal((await child()).comments[0].text,"Use the template");
  assert.equal((await child()).ready,false);
  const complete={organization,id:report.id,requestId:key(),revision:report.revision,task:{id:"draft",status:"Done"}};
  assert.ok((await call("tasks_save",complete)).isError);
  await read("tasks_save",{organization,id:project.id,revision:project.revision,requestId:key(),task:{id:"budget",status:"Done"}});
  assert.equal((await child()).prerequisites[0].met,true);
  await read("tasks_save",complete);
  const full=await preview(proposal(),routes[1].id);
  assert.equal((await second.read("workforce_apply",full)).items.length,6);
  assert.equal(await count(other,"workspace_units"),3);
  assert.equal(await count(db,"projects"),4);
  await db.prepare("UPDATE workspace_owners SET enabled=0").run();
  assert.ok((await call("workforce_status",{organization,requestId:input.requestId})).isError);
  assert.ok((await call("workforce_apply",input)).isError);
});

test("New owner, stale grants, invalid dependencies, interruptions and retries fail closed",async t=>{
  const {db,organization,client,preview,read,call}=await setup(t);
  const plan=proposal();
  plan.selected=["p1","op1"];
  assert.ok((await call("workforce_preview",{organization,proposal:plan})).isError);
  plan.selected.unshift("op0","p0");
  plan.initiatives[1].tasks[0].requires=[{initiative:"p1",task:"draft"}];
  assert.ok((await call("workforce_preview",{organization,proposal:plan})).isError);
  delete plan.initiatives[1].tasks[0].requires;
  const lead=plan.initiatives[0].supervisor;
  delete plan.initiatives[0].supervisor;
  assert.ok((await call("workforce_preview",{organization,proposal:plan})).isError);
  plan.initiatives[0].supervisor=lead;
  plan.initiatives[0].workflows=[{definition:{...definition,steps:[{...step,connector:"Parcel data"}]}}];
  const review=await read("workforce_preview",{organization,proposal:plan});
  assert.ok(review.items[0].gaps.some(g=>g.includes("Parcel data")));
  const input=await preview(plan);
  for(const table of ["projects","operation_records"]){
    await db.prepare("CREATE TRIGGER interrupt BEFORE INSERT ON "+table+" BEGIN SELECT RAISE(ABORT,'interrupt'); END").run();
    assert.ok((await call("workforce_apply",input)).isError);
    for(const target of ["workspace_units","projects","workspace_setups"])assert.equal(await count(db,target),0);
    await db.prepare("DROP TRIGGER interrupt").run();
  }
  await db.prepare("UPDATE workspace_owners SET revision=?").bind(key()).run();
  assert.ok((await call("workforce_apply",input)).isError);
  const approved=await preview(plan);
  const answers=await Promise.all([read("workforce_apply",approved),read("workforce_apply",approved)]);
  assert.equal(answers[0].items[0].id,answers[1].items[0].id);
  assert.equal(await count(db,"projects"),4);
  assert.ok((await call("workforce_preview",{organization,proposal:plan})).isError);
  assert.ok((await call("workforce_apply",{...approved,proposal:proposal()})).isError);
  await db.prepare("INSERT INTO workspace_owners VALUES(?,?,?,?,1,1,?)").bind(organization,issuer,"alternate-user",viewer,key()).run();
  const external=await client(viewer);
  assert.deepEqual((await external.read("workspace_organizations")).organizations.map(o=>o.id),[organization]);
  assert.ok((await external.call("initiatives_list",{organization:"rudi"})).isError);
  assert.equal((await external.read("initiatives_list",{organization})).items.length,0);
  assert.equal((await external.read("workspace_switch",{organization})).readOnly,false);
});

test("Workflow changes update only selected open runs and preserve older decisions and active claims",async t=>{
  const {db,organization,read,call,preview}=await setup(t);
  const plan=proposal();
  plan.selected=["op0"];
  const approved=await preview(plan);
  const first=(await read("workforce_apply",approved)).items[0];
  const {id,revision}=first;
  const workflowId=first.workflows[0].id;
  const start=(i,rev=revision,version=1)=>read("runs_start",{organization,id,revision:rev,workflowId,version,input:"Sample "+i,requestId:key()});
  const list=[];
  for(let i=0;i<5;i++)list.push((await start(i)).run.id);
  const spec={key:"extend",name:first.name,type:"operation",month:base.month,id,revision};
  const change={definition:{...definition,steps:[...definition.steps,{...step,key:"environment",name:"Environmental check",needs:["screen"]}]},
    workflowId,version:1,updateRuns:list.slice(0,2).map(runId=>({runId,version:1}))};
  spec.workflows=[change];
  const extend={profiles:[],initiatives:[spec],selected:["extend"]};
  const stale=await preview(extend);
  await read("runs_update",{organization,id,revision,runId:list[4],version:1,stepKey:"screen",action:"claim",requestId:key()});
  assert.ok((await call("workforce_apply",stale)).isError);
  change.updateRuns.push({runId:list[4],version:2});
  assert.ok((await call("workforce_preview",{organization,proposal:extend})).isError);
  change.updateRuns.pop();
  const input=await preview(extend);
  const saved=(await read("workforce_apply",input)).items[0];
  assert.equal(saved.workflows[0].untouchedRuns,3);
  for(const [i,runId] of list.entries()){
    const {run}=await read("runs_read",{organization,id,runId});
    assert.equal(run.steps.length,i<2?3:2);
    if(i<2)assert.equal(run.history.at(-1).action,"workflow_updated");
  }
  assert.equal((await start(6,saved.revision,2)).run.steps.length,3);
  assert.equal(await count(db,"workspace_setups"),2);
  assert.equal((await read("workforce_apply",input)).duplicate,true);
  assert.ok((await call("workforce_preview",{organization,proposal:extend})).isError);
});

test("Reuse an existing source and specialist without editing it, re-enable units, attach an existing template and report gaps",async t=>{
  const {db,organization,preview,read,call}=await setup(t);
  const plan=proposal();
  plan.selected=["op0","p0"];
  const first=await read("workforce_apply",await preview(plan));
  const [desk,source]=first.items;
  const profileId=desk.profiles.find(p=>p.key==="analyst").id;
  const lead=desk.profiles.find(p=>p.key==="lead").id;
  const unit=desk.businessUnit.id;
  await db.prepare("UPDATE workspace_unit_settings SET enabled=0,version=?").bind(key()).run();
  const proposal2={enableUnits:true,profiles:plan.profiles.map(p=>({...p,profileId:p.key==="lead"?lead:profileId})),
    initiatives:[
      {id:source.id,revision:source.revision,name:source.name,key:"p0",month:base.month,type:"project",referenceOnly:true},
      {...base,key:"extra",type:"project",name:"Reporting",unit:"Acquisitions",members:plan.initiatives[0].members,
       uploads:["Signed authorization"],tasks:plan.initiatives[3].tasks}],
    selected:["p0","extra"]};
  const saved=await read("workforce_apply",await preview(proposal2));
  assert.equal(saved.items[0].action,"reuse");
  assert.equal(saved.items[0].revision,source.revision);
  assert.equal(saved.items[1].businessUnit.id,unit);
  assert.equal(saved.items[1].profiles.find(p=>p.key==="analyst").id,profileId);
  assert.match(saved.items[1].gaps[0],/Signed authorization/);
  const missing={...proposal2,profiles:[],initiatives:[{key:"attach",type:"project",id:source.id,revision:source.revision,
    name:source.name,month:base.month,tasks:[{...task,key:"sign"}],documents:[{key:"template",existing:true,tasks:["sign"]}]}],selected:["attach"]};
  await read("workforce_apply",await preview(missing));
  assert.equal((await read("documents_list",{organization,id:source.id,taskId:"sign"})).total,1);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)").bind(source.id).run();
  const result=await read("tasks_list",{organization,id:saved.items[1].id,taskId:"draft"});
  assert.equal(result.items[0].ready,false);
  assert.doesNotMatch(JSON.stringify(result),/Approve budget/);
  assert.ok((await call("workforce_status",{organization,requestId:saved.requestId})).isError);
});

test("two enrolled organizations isolate Operation retries, private results and revoked owner access",async t=>{
  const {db,other,routes,preview,read,call,mf}=await setup(t);
  const requestId=key();
  async function runIn(route){
    const organization=route.id;
    const plan=proposal();
    plan.selected=["op0"];
    const approved=await preview(plan,organization);
    const [operation]=(await read("workforce_apply",approved)).items;
    const {id,revision}=operation;
    const base={organization,id};
    const start={...base,revision,workflowId:operation.workflows[0].id,version:1,input:"Sample",requestId};
    const runId=(await read("runs_start",start)).run.id;
    assert.equal((await read("runs_start",start)).recordId,runId);
    const ref={...base,runId};
    const step={...ref,revision,stepKey:"screen"};
    const claimed=await read("runs_update",{...step,action:"claim",version:1,requestId:key()});
    const result="Synthetic result "+route.binding;
    const submit={...step,action:"submit",claim:claimed.run.steps[0].claim,version:2,result,requestId:key()};
    await read("runs_update",submit);
    const bucket=await mf.getR2Bucket(route.binding+"_FILES");
    return {start,ref,submit,bucket,result};
  }
  const a=await runIn(routes[0]),b=await runIn(routes[1]);
  const current=async item=>(await read("runs_read",item.ref)).run;
  const records=async store=>(await store.prepare("SELECT * FROM operation_records ORDER BY rowid").all()).results;
  const before=[await records(db),await records(other)];
  assert.notEqual(a.ref.runId,b.ref.runId);
  for(const rows of before){
    assert.equal(rows.filter(row=>row.kind==="run").length,3);
    assert.doesNotMatch(JSON.stringify(rows),/Synthetic result/);
  }
  for(const [item,peer] of [[a,b],[b,a]]){
    assert.equal((await current(item)).steps[0].result,item.result);
    assert.ok((await call("runs_read",{...item.ref,runId:peer.ref.runId})).isError);
    assert.ok((await call("runs_start",{...item.start,organization:peer.ref.organization})).isError);
  }
  await db.prepare("UPDATE workspace_owners SET enabled=0").run();
  for(const [name,args] of [["runs_read",a.ref],["runs_start",a.start],["runs_update",a.submit]]){
    const reply=await call(name,args);
    assert.ok(reply.isError,name);
    assert.ok(!JSON.stringify(reply).includes(a.result));
  }
  assert.equal((await read("runs_update",b.submit)).duplicate,true);
  assert.equal((await current(b)).steps[0].result,b.result);
  assert.deepEqual([await records(db),await records(other)],before);
  for(const {bucket,result} of [a,b]){
    const {objects}=await bucket.list();
    assert.equal(objects.length,1);
    assert.equal(await (await bucket.get(objects[0].key)).text(),result);
  }
});
