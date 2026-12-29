import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {workspace} from "../src/workspace.mjs";
import {execute} from "../src/mcp.mjs";
import {flowUpdate,flowReport,localFlows} from "../src/workflows.mjs";
import {encodePlan,decodePlan,createPlan} from "../src/plan.mjs";


test("Operation routing scopes catalog and tasks to each request across different teams",t=>{
  const dir=mkdtempSync(join(tmpdir(),"routing-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const call=(name,args={})=>execute(workspace(dir,{}),name,args);
  for(const [id,type] of [["inbox","operation"],["marketing","operation"],["launch","campaign"],["build","project"]]){
    const op=call("create",{id,type,name:id,month:"2027-01",supervisor:"Sam"});
    if(type!=="operation")continue;
    const member=call("member",{id,revision:op.revision,member:{name:"Finance",type:"agent",supervisor:"Sam"}});
    const request={id,revision:member.revision,requestId:crypto.randomUUID()};
    const setup=call("workflows_save",{...request,workflow:{name:"Process",inputLabel:"Reference",
      trigger:id==="inbox"?"Triage incoming email":"Review a marketing brief",
      steps:[{...lookup,assignee:"Operations Manager"},{...lookup,key:"finance",name:"Validate budget",
      assignee:"Finance",needs:["intake"]},{...review,needs:["finance"]}]}});
    let revision=setup.revision;
    for(let n=0;n<6;n++){
      const result=call("runs_start",{id,revision,requestId:crypto.randomUUID(),input:"Request "+n,workflowId:setup.workflow.id,version:1});
      revision=result.revision;
    }
    const first=call("operations_work",{id});
    assert.equal(first.total,6);
    assert.equal(first.items.length,5);
    assert.equal(call("projects_operations_work",{id,offset:5}).items.length,1);
    assert.deepEqual(first.items[0].tasks.map(t=>t.status),["Ready","Waiting","Waiting"]);
    assert.equal(first.items[0].tasks[1].assignee,"Finance");
    assert.equal(first.items[0].documents.length,0);
    assert.equal(new Set(first.items.flatMap(group=>group.tasks.map(t=>t.id))).size,15);
  }
  const routes=call("operations_discover");
  assert.deepEqual(routes.items.map(i=>i.id),["inbox","marketing"]);
  assert.equal(call("projects_operations_discover",{offset:1}).items.length,1);
  assert.doesNotMatch(JSON.stringify(routes),/Request 0|Finance|Sam/);
  assert.throws(()=>call("operations_work",{id:"launch"}),/Operation/);
  assert.throws(()=>call("operations_discover",{offset:-1}),/bounds/);
});

const lookup={key:"intake",name:"Verify reference",instruction:"Find the original record.",output:"Record reference",assignee:"Research",skill:"lookup",connector:"Records"};
const review={key:"check",kind:"decision",name:"Review",instruction:"Choose whether to continue.",output:"Decision",assignee:"Sam",needs:["intake"]};
const workflow={name:"Check request",trigger:"New request",inputLabel:"Reference",steps:[lookup,review]};
function setup(t,type="operation"){
  const dir=mkdtempSync(join(tmpdir(),"workflow-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const call=(name,data={})=>execute(workspace(dir,{}),name,{id:"example",...data});
  call("create",{type,name:"Support",month:"2027-01",supervisor:"Sam"});
  const save=(name,data)=>call(name,{revision:call("read").revision,requestId:crypto.randomUUID(),...data});
  return {save,call};
}
test("Operation steps are scoped to a run, survive reopen and require a supervised, verified claim",t=>{
  const {call,save}=setup(t);
  assert.equal(call("operations_context").manager,"Operations Manager");
  const draft=save("workflows_save",{workflow});
  assert.match(draft.gaps[0],/Research/);
  const start={workflowId:draft.workflow.id,version:1};
  assert.throws(()=>save("runs_start",{...start,input:"Ref"}),/Missing teammate/);
  call("member",{revision:call("read").revision,member:{type:"agent",name:"Research",supervisor:"Sam",responsibilities:"Check sources"}});
  assert.equal(call("operations_context").team.at(-1).responsibilities,"Check sources");
  const runs=Array.from({length:5},(_,i)=>save("runs_start",{...start,input:"Ref "+i}).run);
  assert.equal(new Set(runs.map(r=>r.id)).size,5);
  assert.equal(call("runs_list").total,5);
  assert.equal(call("projects_runs_list",{query:"ref 2"}).total,1);
  assert.equal(call("report").total,0);
  const runId=runs[0].id;
  const read=()=>call("runs_read",{runId}).run;
  const update=(action,args={})=>save("runs_update",{runId,version:read().version,action,...args}).run;
  const stepKey="intake";
  assert.throws(()=>update("claim",{stepKey:"check"}),/waiting/);
  assert.throws(()=>update("claim",{stepKey}),/Verify/);
  const spec={stepKey,connector:"Records",skill:"lookup"};
  update("block",{stepKey,result:"No connection"});
  assert.equal(read().status,"Blocked");
  update("retry",{stepKey});
  const claim=update("claim",spec).steps[0].claim;
  assert.throws(()=>update("claim",spec),/Claim/);
  update("pause");
  assert.throws(()=>update("submit",{stepKey,claim,result:"One"}),/Resume/);
  update("resume");
  assert.throws(()=>update("submit",{stepKey,claim:"other",result:"One"}),/Claim/);
  update("submit",{stepKey,claim,result:"One"});
  assert.equal(read().status,"Needs review");
  assert.throws(()=>update("submit",{stepKey:"check",result:"Yes"}),/human/);
  assert.throws(()=>update("review",{stepKey:"check",result:"Yes"}),/Invalid/);
  const context=call("operations_context");
  const current={type:"role",team:context.team};
  const accepted=flowUpdate(current,read(),{action:"review",stepKey:"check",result:"Accepted"},true);
  assert.equal(flowReport(current,accepted).status,"Completed");
  const refuse={action:"decline",stepKey:"check",result:"Insufficient evidence"};
  assert.throws(()=>flowUpdate(current,read(),refuse),/human/);
  const declined=flowUpdate(current,read(),refuse,true);
  assert.equal(flowReport(current,declined).status,"Declined");
  assert.throws(()=>flowUpdate(current,declined,{action:"pause"}),/complete/);
  assert.equal(call("runs_read",{runId:runs[1].id}).run.status,"Ready");
  save("workflows_save",{...start,workflow:{...workflow,name:"Revised"}});
  assert.equal(read().name,workflow.name);
  assert.throws(()=>save("runs_start",{...start,input:"Late"}),/changed/);
  assert.throws(()=>call("runs_read",{runId:"unknown"}),/Unknown/);
});
test("invalid dependencies, duplicate keys, stale revisions and other initiative types fail closed",t=>{
  const {call,save}=setup(t);
  for(const steps of [[review,lookup],[lookup,lookup],[]])
    assert.throws(()=>save("workflows_save",{workflow:{...workflow,steps}}));
  assert.throws(()=>call("workflows_save",{revision:"wrong",workflow,requestId:"sample-id"}),/changed/);
  for(const type of ["project","campaign"]){
    const other=setup(t,type);
    assert.throws(()=>other.call("runs_list"),/Operation/);
    assert.throws(()=>other.save("workflows_save",{workflow}),/Operation/);
  }
});

test("local run evidence requires format 6, intact prerequisites and consistent history",()=>{
  const plan=createPlan("Intake","2027-01","role","Sam");
  assert.equal(JSON.parse(encodePlan(plan,"test")).version,1);
  const setup=localFlows(plan,"workflows_save",{requestId:"save-flow",workflow:{
    ...workflow,steps:[{...lookup,assignee:"Operations Manager"},review]}});
  const args={workflowId:setup.workflow.id,version:1,input:"Example",requestId:"setup-run"};
  const {next}=localFlows(setup.next,"runs_start",args);
  const raw=encodePlan(next,"test");
  assert.equal(JSON.parse(raw).version,6);
  assert.deepEqual(decodePlan(raw).plan.automation,next.automation);
  assert.throws(()=>localFlows(next,"runs_start",args),/already used/);
  assert.throws(()=>decodePlan(raw.replace('"version":6','"version":1')),/file version/);
  for(const damage of [
    run=>delete run.steps[0].needs,run=>run.history.pop(),run=>run.workflowVersion++,
    run=>Object.assign(run.steps[1],{state:"Done",result:"Skipped prerequisite"})
  ]){
    const broken=JSON.parse(raw);
    damage(broken.plan.automation.runs[0]);
    assert.throws(()=>decodePlan(JSON.stringify(broken)),/Invalid workflow/);
  }
});

test("format, dependencies and linked project evidence survive reopening a private request",t=>{
  const dir=mkdtempSync(join(tmpdir(),"file-step-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const call=(name,args)=>execute(workspace(dir,{}),name,{id:"test",...args});
  call("create",{name:"Support",month:"2026-12",type:"operation",supervisor:"Owner"});
  const edit=(action,input)=>call(action,{revision:call("read").revision,requestId:crypto.randomUUID(),...input});
  const step={key:"table",name:"Report",output:"Table",format:"csv",days:4,assignee:"Operations Manager",instruction:"Build"};
  const draft=s=>edit("workflows_save",{workflow:{...workflow,steps:[s]}});
  assert.throws(()=>draft({...step,days:0}));
  assert.throws(()=>draft({...step,format:"html"}));
  const {workflow:w}=draft(step);
  const {run}=edit("runs_start",{workflowId:w.id,version:1,input:"Ticket"});
  const update=(action,version,fields)=>edit("runs_update",{runId:run.id,version,action,...fields});
  const claim=update("claim",1,{stepKey:step.key}).run.steps[0].claim;
  const input={stepKey:step.key,result:"Done",claim};
  assert.throws(()=>update("submit",2,input));
  assert.throws(()=>update("submit",2,{...input,file:{filename:"../secret.csv",base64:btoa("x")}}));
  const file={filename:"result.csv",base64:btoa("one,two")};
  const saved=update("submit",2,{...input,file});
  assert.equal(saved.run.steps[0].file.base64,undefined);
  assert.equal(call("runs_read",{runId:run.id,fileStep:"table"}).file.base64,file.base64);
  const project=update("promote",3,{projectName:"Next"}).run.project;
  const linked=call("documents",{id:project.id,taskId:step.key});
  assert.equal(linked.total,1);
  assert.equal(call("runs_read",{runId:run.id}).run.project.id,project.id);
  assert.throws(()=>update("promote",4,{projectName:"Duplicate"}));
});

test("Claude attachment adapter resolves only a claimed file in the private exchange",async t=>{
  const {attachmentInput}=await import("../src/claude-attachment.mjs");
  const {mkdirSync,writeFileSync,symlinkSync,realpathSync}=await import("node:fs");
  const root=realpathSync(mkdtempSync(join(tmpdir(),"exchange-")));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const runId=crypto.randomUUID(),folder=join(root,runId);
  mkdirSync(folder,{mode:0o700});
  const event={tool_name:"mcp__rudi-workspace-owner__runs_update",hook_event_name:"PreToolUse",
    tool_input:{id:crypto.randomUUID(),organization:"rudi",action:"submit",runId,claim:crypto.randomUUID(),
      requestId:crypto.randomUUID(),stepKey:"work",file:{base64:"@attach",filename:"work.csv"}}};
  writeFileSync(join(folder,"work.csv"),"a,b");
  assert.equal(attachmentInput(event,root).file.base64,btoa("a,b"));
  assert.equal(attachmentInput({...event,tool_name:"other"},root),undefined);
  const args=event.tool_input;
  args.organization="other";
  assert.throws(()=>attachmentInput(event,root));
  args.organization="rudi";
  args.file.filename="../work.csv";
  assert.throws(()=>attachmentInput(event,root));
  args.file.filename="work.md";
  symlinkSync(join(folder,"work.csv"),join(folder,"work.md"));
  assert.throws(()=>attachmentInput(event,root));
});
