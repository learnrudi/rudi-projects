import {flowSave,flowReadiness,flowReport} from "../../src/workflows.mjs";
import {requireSetup,unique,normalized,bounded} from "./workforce-review.mjs";

function upgrade(plan,run,workflow,selection,stamp){
  const report=flowReport(plan,run);
  requireSetup(run.version===selection.version&&run.workflowId===workflow.id&&run.history.length<500&&
    !["Declined","Completed","Running","Paused"].includes(report.status)&&!report.steps.some(s=>s.gap),
    "Selected run changed, claimed, paused, finished or lacks supervision. Refresh runs_read or defer it.");
  const steps=new Map(workflow.steps.map(step=>[step.key,step]));
  for(const old of run.steps){
    const next=steps.get(old.key);
    requireSetup(next&&next.kind===old.kind&&old.needs.every(k=>next.needs.includes(k)),
      "Keep existing step types and prerequisites on open work.");
    if(old.state!=="Pending"||old.kind==="decision")
      requireSetup(Object.keys(next).every(k=>JSON.stringify(next[k])===JSON.stringify(old[k])),
        "Preserve evidence, blocked steps and human decisions. Apply this workflow to future work only.");
  }
  const before=new Map(run.steps.map(step=>[step.key,step]));
  return {...run,workflowVersion:workflow.version,version:run.version+1,updatedAt:stamp,
    steps:workflow.steps.map(step=>before.get(step.key)?.state==="Pending"||!before.has(step.key)?
      {...step,state:"Pending"}:before.get(step.key)),
    history:[...run.history,{action:"workflow_updated",at:stamp,workflowVersion:workflow.version}]};
}

const latest=" AND NOT EXISTS (SELECT 1 FROM operation_records n WHERE n.project=r.project AND n.record=r.record AND n.version>r.version)";
export async function prepareFlows(ctx,item){
  const {spec,slug,plan}=item;
  const proposals=spec.workflows??[];
  requireSetup(!proposals.length||plan.type==="role","Only Operations can have reusable workflows.");
  if(plan.type!=="role")return [];
  const rows=item.id?await ctx.observe("SELECT json_group_array(json_array(record,version,kind,document->>'$.name',document->>'$.workflowId')) AS value FROM (SELECT * FROM operation_records r WHERE project=?"+latest+" ORDER BY record)",slug):[];
  if(item.supervisionChanges.length){
    item.affectedRuns=rows.filter(r=>r[2]==="run").map(([id,version])=>({id,version}));
    if(item.affectedRuns.length)item.gaps.add("Current supervision applies to existing runs. Check active work before proceeding.");
  }
  const names=new Map(rows.filter(r=>r[2]==="workflow").map(r=>[normalized(r[3]),r[0]]));
  unique(proposals,w=>normalized(w.definition.name));
  unique(proposals.filter(w=>w.workflowId),w=>w.workflowId);
  const load=async(kind,id)=>JSON.parse(await ctx.db.prepare("SELECT document FROM operation_records WHERE project=? AND record=? AND kind=? ORDER BY version DESC LIMIT 1").bind(slug,id,kind).first("document"));
  const save=(kind,record)=>ctx.write("INSERT INTO operation_records(project,record,kind,version,document,actor,request_key,fingerprint,action) VALUES(?,?,?,?,?,?,?,?,?)",
    slug,record.id,kind,record.version,bounded(record),ctx.actor.sub,"setup:"+ctx.args.requestId+":"+record.id,ctx.args.reviewVersion??"preview","workforce_apply");
  const changes=[];
  for(const input of proposals){
    const id=input.workflowId;
    const previous=id?await load("workflow",id):null;
    const match=names.get(normalized(input.definition.name));
    requireSetup((!match||match===id)&&(id?previous&&previous.version===input.version:!input.version&&!input.updateRuns?.length),
      "Workflow already exists or changed. Select its exact ID and current version.");
    const workflow=flowSave(input.definition,previous);
    const timing=input.timing??previous?.timing;
    if(timing){
      Intl.DateTimeFormat("en",{timeZone:timing.timeZone});
      workflow.timing={...timing,enabled:false};
    }
    const gaps=flowReadiness(plan,workflow);
    requireSetup(!gaps.length,gaps.join(" "));
    for(const step of workflow.steps)if(step.connector)item.gaps.add("Verify connector access before execution: "+step.connector);
    save("workflow",workflow);
    const runs=[];
    for(const selection of unique(input.updateRuns??[],r=>r.runId).values()){
      const run=await load("run",selection.runId);
      requireSetup(run&&run.workflowId===id,"Selected run unavailable in this workflow.");
      const updated=upgrade(plan,run,workflow,selection,ctx.stamp);
      save("run",updated);
      runs.push({id:run.id,version:updated.version});
    }
    changes.push({id:workflow.id,name:workflow.name,version:workflow.version,timing:workflow.timing,runs,
      untouchedRuns:rows.filter(r=>r[2]==="run"&&r[4]===id&&!runs.some(run=>run.id===r[0])).length});
  }
  return changes;
}
