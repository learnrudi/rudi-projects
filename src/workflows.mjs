import {requestFile,requestRequirement,requestSchedule,requestMetadata} from "./request-files.mjs";
// Shared by the editor, the local stack and both Workers. No provider access.
const flowText=(value,label,max=120,optional=false)=>{
  if(optional&&value===undefined)return "";
  if(typeof value!=="string"||(!optional&&!value.trim())||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))
    throw Error("Check "+label+" (up to "+max+" characters).");
  return value.trim();
};
const flowKey=value=>{
  if(typeof value!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(value))throw Error("Invalid workflow or step ID.");
  return value;
};
function flowSteps(items){
  if(!Array.isArray(items)||!items.length||items.length>32)throw Error("Include 1 to 32 steps.");
  const seen=new Set();
  return items.map(item=>{
    const key=flowKey(item.key),kind=item.kind??"work";
    const needs=item.needs??[];
    if(!Array.isArray(needs)||needs.some(k=>!seen.has(k))||new Set(needs).size!==needs.length)
      throw Error("Choose each prerequisite once from earlier steps.");
    if(seen.has(key)||!["work","decision"].includes(kind))throw Error("Use unique step keys and valid step types.");
    seen.add(key);
    return {key,kind,...requestRequirement(item,kind),needs:[...needs],name:flowText(item.name,"step name"),
      assignee:flowText(item.assignee,"teammate",100),instruction:flowText(item.instruction,"instructions",1200),
      output:flowText(item.output,"expected output",600),skill:flowText(item.skill,"skill",120,true),
      connector:flowText(item.connector,"connector",120,true)};
  });
}

export function flowDefinition(input){
  return {name:flowText(input.name,"workflow name"),trigger:flowText(input.trigger,"trigger",240),
    inputLabel:flowText(input.inputLabel,"input name",80),steps:flowSteps(input.steps)};
}

function flowManager(team){
  const matches=team.filter(m=>m.type==="agent"&&m.skills?.split(" · ").includes("rudi-initiative-manager"));
  if(matches.length===1&&team.some(m=>m.type==="human"&&m.name===matches[0].supervisor))return matches[0];
}
function flowGap(team,step){
  const member=team.find(m=>m.name===step.assignee);
  if(!member)return "Missing teammate: "+step.assignee;
  if(member.type==="human"&&(step.format??"text")!=="text")return "Assign required files to a work agent before human review.";
  if(step.kind==="decision"&&member.type!=="human")return "A decision needs a human reviewer.";
  if(member.type==="agent"&&!team.some(m=>m.type==="human"&&m.name===member.supervisor))
    return "Confirm a human supervisor for "+member.name+".";
  return "";
}

export function operationContext(plan){
  if(plan.type!=="role")throw Error("Select an Operation.");
  const manager=flowManager(plan.team);
  const team=plan.team.map(({name,type,role,responsibilities,supervisor,skills,teamGroup})=>
    ({name,type,role,responsibilities,supervisor,skills,teamGroup}));
  return {type:"operation",purpose:"Ongoing responsibilities with a persistent team and repeatable workflows.",
    name:plan.name,domain:plan.domain,objective:plan.objective,job:plan.strategy,target:plan.target,connections:plan.connections,
    manager:manager?.name??null,team,
    guidance:"Use one supervised manager. Check Team and directory before adding a missing specialist. Verify skills, connector access and scope in this host. Claim eligible work before execution. Submit evidence, block on missing access and leave human steps to the owner."};
}

export function flowReadiness(plan,workflow){
  const gaps=[];
  if(!flowManager(plan.team))gaps.push("Confirm one supervised Operations Manager.");
  for(const step of workflow.steps){
    const gap=flowGap(plan.team,step);
    if(gap)gaps.push(gap);
  }
  return [...new Set(gaps)];
}

const flowFinished=run=>run.steps.every(step=>step.state==="Done");
const flowEligible=(run,step)=>step.needs.every(k=>run.steps.some(s=>s.key===k&&s.state==="Done"));
export function flowReport(plan,run){
  const manager=flowManager(plan.team);
  const steps=run.steps.map(s=>{
    const gap=manager?flowGap(plan.team,s):"Confirm one supervised Operations Manager.";
    const ready=!run.paused&&!run.rejected&&s.state==="Pending"&&flowEligible(run,s);
    const human=plan.team.some(m=>m.name===s.assignee&&m.type==="human");
    return {...s,gap,human,ready:ready&&!gap};
  });
  const ready=steps.filter(s=>s.ready&&!s.human).map(s=>s.key);
  const review=steps.filter(s=>s.ready&&s.human).map(s=>s.key);
  const active=steps.some(s=>s.state==="Claimed");
  let status="Blocked";
  if(run.rejected)status="Declined";
  else if(flowFinished(run))status="Completed";
  else if(run.paused)status="Paused";
  else if(active)status="Running";
  else if(ready.length)status="Ready";
  else if(review.length)status="Needs review";
  return {...run,steps,status,ready,review};
}
export function flowSummary(plan,run){
  const {id,name,version,workflowId,input,status,ready,review,steps,updatedAt}=flowReport(plan,run);
  return {id,name,version,workflowId,input,status,ready,review,updatedAt,total:steps.length,
    done:steps.filter(s=>s.state==="Done").length};
}
export function flowSave(input,previous){
  const definition=flowDefinition(input);
  return {...definition,id:previous?.id??crypto.randomUUID(),version:(previous?.version??0)+1};
}
export function flowStart(plan,workflow,input,requestId){
  const gaps=flowReadiness(plan,workflow);
  if(gaps.length)throw Error(gaps.join(" "));
  const updatedAt=new Date().toISOString();
  return {id:crypto.randomUUID(),workflowId:workflow.id,version:1,workflowVersion:workflow.version,
    name:workflow.name,inputLabel:workflow.inputLabel,input:flowText(input,workflow.inputLabel,2000),
    requestId:flowKey(requestId),updatedAt,paused:false,history:[{action:"start",at:updatedAt}],
    steps:workflow.steps.map(step=>({...step,state:"Pending"}))};
}

const flowEvidence=value=>flowText(value,"result or reason",8000);
function flowTransition(plan,run,args,humanAction){
  const {action,stepKey}=args;
  const row=run.steps.find(s=>s.key===stepKey);
  if(!row)throw Error("Select an existing step.");
  if(!flowEligible(run,row)||row.state==="Done")throw Error("This step is waiting or already finished.");
  const member=plan.team.find(m=>m.name===row.assignee);
  if(action==="block"||action==="retry"){
    if(action==="retry"?row.state!=="Blocked":row.state==="Blocked")throw Error("Check the current step status.");
    row.state=action==="retry"?"Pending":"Blocked";
    row.reason=action==="retry"?"":flowEvidence(args.result);
    delete row.claim;
    return;
  }
  const gap=flowGap(plan.team,row);
  if(gap)throw Error(gap);
  if(member.type==="human"){
    if(!humanAction||!["review","decline"].includes(action)||row.state!=="Pending")throw Error("Leave this step for human review in Workspace.");
  }else{
    if(action==="claim"&&row.state==="Pending"){
      if((row.skill&&args.skill!==row.skill)||(row.connector&&args.connector!==row.connector))
        throw Error("Verify the required skill and connector on this host before claiming.");
      row.claim=crypto.randomUUID();
      row.state="Claimed";
      return;
    }
    if(action!=="submit"||row.state!=="Claimed"||!row.claim||args.claim!==row.claim)
      throw Error("Claim this step first and submit the current claim ID.");
  }
  if(action==="submit"&&(row.format??"text")!=="text")row.file=requestFile(row.format,args.file);
  else if(args.file!==undefined)throw Error("This step expects a text result.");
  row.result=flowEvidence(args.result);
  if(action==="decline"){
    row.state="Declined";
    run.rejected=true;
  }else row.state="Done";
  delete row.claim;
}
function requestPromotion(plan,before,args){
  if(!before||!flowManager(plan.team)||!flowFinished(before)||before.rejected||before.project||before.history.length>=500||
    args.file||args.stepKey)throw Error("Choose an unpromoted completed run with a supervised manager.");
  const name=flowText(args.projectName,"project name",90);
  const updatedAt=new Date().toISOString();
  return {...before,project:{name},version:before.version+1,updatedAt,history:[...before.history,{action:"promote",at:updatedAt}]};
}
export function flowUpdate(plan,before,args,humanAction=false){
  if(args.action==="promote")return requestPromotion(plan,before,args);
  if(args.file!==undefined&&args.action!=="submit")throw Error("Files require a claimed submission.");
  if(!["claim","submit","block","retry","pause","resume","review","decline"].includes(args.action))throw Error("Unknown run action.");
  if(before.rejected||flowFinished(before))throw Error("This run is complete.");
  if(!flowManager(plan.team))throw Error("Confirm one supervised Operations Manager.");
  const run=structuredClone(before),{action,stepKey}=args;
  if(action==="resume"||action==="pause"){
    if(run.paused===(action==="pause")||stepKey)throw Error("Check the run status.");
    run.paused=action==="pause";
  }
  else{
    if(run.paused)throw Error("Resume this run first.");
    flowTransition(plan,run,args,humanAction);
  }
  if(run.history.length>=500)throw Error("This run has reached its history limit.");
  run.updatedAt=new Date().toISOString();
  run.version++;
  run.history.push({action,at:run.updatedAt,...(stepKey?{stepKey}:{}),
    ...(action==="block"?{reason:flowEvidence(args.result)}:{})});
  return run;
}

export function validFlowData(type,data){
  if(type!=="role"||!Array.isArray(data?.workflows)||!Array.isArray(data?.runs))throw Error("Invalid Operation data.");
  const ids=new Set();
  for(const item of [...data.workflows,...data.runs]){
    if(ids.has(flowKey(item.id))||!Number.isSafeInteger(item.version)||item.version<1)throw Error("Invalid workflow version.");
    ids.add(item.id);
  }
  for(const workflow of data.workflows){
    flowDefinition(workflow);
    if(workflow.steps.some(step=>!Array.isArray(step.needs)))throw Error("Invalid stored dependencies.");
  }
  const starts=new Set();
  for(const run of data.runs){
    const source=data.workflows.find(w=>w.id===run.workflowId);
    if(!source||!Array.isArray(run.history)||run.history.length!==run.version||run.history.length>500||
      run.history[0]?.action!=="start"||run.updatedAt!==run.history.at(-1)?.at||
      !Number.isSafeInteger(run.workflowVersion)||run.workflowVersion<1||run.workflowVersion>source.version||
      typeof run.paused!=="boolean"||starts.has(run.requestId))throw Error("Invalid workflow history.");
    starts.add(run.requestId);
    flowText(run.inputLabel,"input name",80);
    flowText(run.input,"input",2000);
    flowText(run.name,"run name");
    flowKey(run.requestId);
    flowSteps(run.steps);
    if((run.rejected??false)!==run.steps.some(s=>s.state==="Declined"))throw Error("Invalid decision.");
    for(const step of run.steps){
      if(!Array.isArray(step.needs)||!["Pending","Done","Claimed","Blocked","Declined"].includes(step.state)||
        (step.state!=="Pending"&&!flowEligible(run,step)))throw Error("Invalid workflow step.");
      if(step.state==="Blocked")flowEvidence(step.reason);
      if(step.state==="Done"||step.state==="Declined")flowEvidence(step.result);
      if(step.state==="Claimed")flowKey(step.claim);
      if(step.file||step.state==="Done"&&(step.format??"text")!=="text"){
        if(step.state!=="Done")throw Error("Unexpected file.");
        requestFile(step.format,step.file);
      }
    }
    for(const event of run.history){
      if(!["start","claim","submit","review","decline","block","retry","pause","resume","promote","workflow_updated"].includes(event.action)||
        (!["start","pause","resume","promote","workflow_updated"].includes(event.action)&&!run.steps.some(s=>s.key===event.stepKey)))
        throw Error("Invalid history event.");
      if(!Number.isFinite(Date.parse(event.at)))throw Error("Invalid history date.");
    }
  }
  return structuredClone(data);
}


// A step is the durable task. Derive the private views from the same record so
// retries, pauses and past runs never produce extra tasks or stale copies.
function workState(step,run){
  if(step.state==="Done"||step.state==="Declined")return step.state;
  if(run.rejected)return "Cancelled";
  if(run.paused)return "Paused";
  if(step.gap||step.state==="Blocked")return "Blocked";
  if(step.state==="Claimed")return "In progress";
  if(!step.ready)return "Waiting";
  return step.human?"Needs review":"Ready";
}

export function operationWork(plan,record){
  const run=flowReport(plan,record);
  const tasks=[],deliverables=[],documents=[],dates=requestSchedule(run);
  for(const step of run.steps){
    const id=run.id+":"+step.key;
    const status=workState(step,run);
    const needs=step.needs.map(key=>run.id+":"+key);
    const last=run.history.findLast(event=>event.stepKey===step.key);
    const updatedAt=last?.at??run.history[0].at;
    const {start,end}=dates.get(step.key);
    const source={stepKey:step.key,assignee:step.assignee,updatedAt,format:step.format??"text",start,end};
    tasks.push({...source,id,name:step.name,needs,status,reason:step.reason||step.gap||""});
    const saved=!!(step.result||step.digest)&&["Done","Declined"].includes(step.state);
    const deliverable={...source,id:id+":output",taskId:id,name:step.name,expected:step.output,
      status:saved?"Submitted":status,available:saved};
    deliverables.push(deliverable);
    if(saved)documents.push({...source,id:id+":document",deliverableId:deliverable.id,taskId:id,
      title:step.file?.filename??step.name,format:step.file?step.format:"text/plain",filename:step.file?.filename??step.key+".txt",size:step.file?.size});
  }
  return {...flowSummary(plan,record),workflowVersion:run.workflowVersion,
    startedAt:run.history[0].at,project:run.project,tasks,deliverables,documents};
}

// Routing discloses only the minimum catalog metadata needed to select an
// Operation. Inputs, results, team instructions and prior runs stay private.
export function operationRoute(id,name,workflow){
  const {id:workflowId,version,trigger,inputLabel}=workflow;
  return {id,name,workflowId,version,workflow:workflow.name,trigger,inputLabel};
}

export function flowPage(plan,name,items){
  if(name==="workflows_list"){
    return items.map(w=>({...w,gaps:flowReadiness(plan,w)}));
  }
  if(name==="operations_work")return items.map(r=>operationWork(plan,r));
  return items.map(r=>flowSummary(plan,r));
}
export function flowResult(plan,name,record){
  return name==="workflows_save"?{workflow:record,gaps:flowReadiness(plan,record)}:{run:requestMetadata(flowReport(plan,record))};
}
export function flowChange(plan,name,args,prior,humanAction=false){
  if(plan.type!=="role")throw Error("Select an Operation.");
  if((!prior&&(name!=="workflows_save"||args.workflowId))||prior?.version!==args.version)
    throw Error("The workflow or run changed. Read it again.");
  if(name==="workflows_save")return flowSave(args.workflow,prior);
  if(name==="runs_start")return flowStart(plan,prior,args.input,args.requestId);
  if(name==="runs_update")return flowUpdate(plan,prior,args,humanAction);
  throw Error("Unknown workflow change.");
}

export function localFlows(plan,name,args,humanAction=false){
  if(plan.type!=="role")throw Error("Select an Operation.");
  const {workflows=[],runs=[]}=plan.automation??{};
  const list=name.startsWith("workflows_")?workflows:runs;
  if(name==="operations_context")return operationContext(plan);
  if(name==="workflows_list"||name==="runs_list"||name==="operations_work"){
    const query=args.query?.toLowerCase(),offset=args.offset??0;
    const items=list.filter(row=>(!args.runId||row.id===args.runId)&&(!args.workflowId||(row.workflowId??row.id)===args.workflowId)&&
      (!query||row.input.toLowerCase().includes(query)));
    return {total:items.length,offset,items:flowPage(plan,name,items.slice(offset,offset+(name==="operations_work"?5:20)))};
  }
  const old=args.runId?runs.find(r=>r.id===args.runId):workflows.find(w=>w.id===args.workflowId);
  if(name==="runs_read"){
    if(!old)throw Error("Unknown run.");
    const run=flowReport(plan,old);
    if(args.fileStep){
      const file=old.steps.find(s=>s.key===args.fileStep)?.file;
      if(!file)throw Error("No saved file for this step.");
      return {file};
    }
    return {run:requestMetadata(run)};
  }
  if(typeof args.requestId!=="string"||!/^[a-zA-Z0-9_-]{8,80}$/.test(args.requestId))throw Error("Supply a unique request ID.");
  if(name==="runs_start"&&runs.some(r=>r.requestId===args.requestId))throw Error("Request already used. Check existing runs.");
  const record=flowChange(plan,name,args,old,humanAction);
  if(record.project)record.project.id="run-"+record.id.toLowerCase();
  const next=[record,...list.filter(r=>r.id!==record.id)];
  const automation=name==="workflows_save"?{workflows:next,runs}:{workflows,runs:next};
  return {next:{...plan,automation},...flowResult(plan,name,record)};
}
