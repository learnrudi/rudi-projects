import {hostedSpace} from "./workforce-work.mjs";
import {scope} from "./owner-scope.mjs";
import {waitingIndex} from "../../src/initiative-actions.mjs";
import {validatePlan} from "../../src/plan.mjs";
import {taskReport} from "../../src/task-manager.mjs";

const unavailable={error:"Prerequisite unavailable. Check the initiative and task IDs and current owner access."};
const columns="SELECT i.plan_uuid AS id,p.document,p.revision,p.slug";
const slugOf=ref=>ref.workspace===hostedSpace?"w-"+ref.project:null;
const sources=plan=>plan.tasks.flatMap(t=>(t.prerequisites??[]).map(slugOf).filter(Boolean));

// Only follow authorized edges. Pin every consulted revision and membership in the
// same transaction as the dependent edit, including indirect edges in cycle checks.
export async function hostedPrerequisites(db,email,row,sourceId){
  const before=JSON.parse(row.document);
  const guards=[],plans=new Map();
  async function load(slugs,uuid=null){
    const pending=[...new Set(slugs)].filter(s=>!plans.has(s)&&s!==row.slug);
    if(!pending.length&&!uuid)return;
    const {results}=await db.prepare(columns+scope+
      " AND (p.slug IN (SELECT value FROM json_each(?)) OR i.plan_uuid=?)")
      .bind(email,JSON.stringify(pending),uuid).all();
    for(const {slug,id,revision,document} of results){
      if(slug===row.slug)continue;
      const plan=JSON.parse(document);
      plans.set(slug,{id,revision,plan,tasks:new Map(plan.tasks.map(t=>[t.id,t]))});
      guards.push(db.prepare("INSERT INTO workspace_preconditions(valid) SELECT EXISTS(SELECT 1"+scope+
        " AND p.slug=? AND p.revision=?)").bind(email,slug,revision));
    }
    // An inaccessible prerequisite must not be cleared if access returns mid-save.
    for(const slug of pending)if(!plans.has(slug)){
      plans.set(slug,null);
      guards.push(db.prepare("INSERT INTO workspace_preconditions(valid) SELECT NOT EXISTS(SELECT 1"+scope+
        " AND p.slug=?)").bind(email,slug));
    }
  }
  await load(sources(before),sourceId);
  const checkedAt=new Date().toISOString();
  function read(ref){
    const source=plans.get(slugOf(ref)),task=source?.tasks.get(ref.task);
    if(task&&!task.retired)return {projectName:source.plan.name,name:task.name,kind:task.kind,status:task.status,
      owner:task.assignee,start:task.start,due:task.end,revision:source.revision,checkedAt};
  }
  function publicRef(ref){
    if(!ref.project)return ref;
    const {workspace,...fields}=ref;
    return {...fields,project:plans.get(slugOf(ref)).id};
  }
  async function check(after){
    if(!sources(after).length)return;
    const old=waitingIndex(before),next=waitingIndex(after);
    const graph=new Map([[row.slug,next]]);
    for(const [id,edges] of next){
      const prior=old.get(id);
      if(prior&&[...edges.local].every(k=>prior.local.has(k))&&
        edges.refs.every(r=>prior.refs.some(p=>p.project===r.project&&p.task===r.task&&p.workspace===r.workspace)))continue;
      const error=await checkPath(row.slug,id,graph,plans,load);
      if(error)return error;
    }
  }
  return {read,guards,check,publicRef,source:[...plans].find(([,p])=>p?.id===sourceId)};
}

// A parent waits for children and children inherit waits. Check new edges even
// when a local move closes a loop through a different initiative.
async function checkPath(root,start,graph,plans,load){
  const stack=[[root,start]],seen=new Set();
  while(stack.length){
    const [slug,id]=stack.pop(),key=slug+"/"+id;
    if(seen.has(key))continue;
    seen.add(key);
    if(!graph.has(slug)){
      const source=plans.get(slug);
      if(!source)return unavailable;
      graph.set(slug,waitingIndex(source.plan));
    }
    const edges=graph.get(slug).get(id);
    if(!edges)return unavailable;
    await load(edges.refs.map(slugOf).filter(Boolean));
    const links=[...edges.local].map(t=>[slug,t]).concat(edges.refs.map(ref=>[slugOf(ref),ref.task]));
    for(const [s,t] of links){
      if(s===root&&t===start)return {error:"These dependencies create a cycle across tasks or initiatives."};
      stack.push([s,t]);
    }
  }
}

export function changePrerequisite(row,{taskId,operation="add",prerequisite},refs){
  const plan=JSON.parse(row.document),task=plan.tasks.find(t=>t.id===taskId);
  if(!task||task.retired)return unavailable;
  const saved=task.prerequisites??[];
  let next;
  if(operation==="remove-unavailable"){
    if(prerequisite)return unavailable;
    next=saved.filter(ref=>refs.read(ref));
    delete task.hiddenPrerequisites;
  }else{
    if(!prerequisite||!refs.source)return unavailable;
    const [slug,source]=refs.source;
    if(!source.tasks.has(prerequisite.task)||operation==="add"&&source.tasks.get(prerequisite.task).retired)return unavailable;
    const matches=ref=>slugOf(ref)===slug&&ref.task===prerequisite.task;
    next=saved.filter(ref=>!matches(ref));
    if(operation==="add")next=saved.some(matches)?saved:
      [...saved,{workspace:hostedSpace,project:slug.slice(2),task:prerequisite.task}];
  }
  if(next.length)task.prerequisites=next;
  else delete task.prerequisites;
  try{validatePlan({...plan,library:undefined})}catch{return unavailable}
  return {document:JSON.stringify(plan),taskId};
}

export async function prerequisiteReport(db,email,{id,taskId}){
  const row=await db.prepare(columns+scope+" AND i.plan_uuid=?").bind(email,id).first();
  if(!row)return unavailable;
  const plan=JSON.parse(row.document);
  if(taskId&&!plan.tasks.some(t=>t.id===taskId))return unavailable;
  const refs=await hostedPrerequisites(db,email,row);
  const report=taskReport(plan,new Date(),refs.read);
  const tasks=report.tasks.filter(t=>t.prerequisites&&(!taskId||t.id===taskId))
    .map(t=>({...t,prerequisites:t.prerequisites.map(refs.publicRef)}));
  const {results:dependents}=await db.prepare(
    "SELECT i.id AS project,i.document->>'$.name' AS projectName,t.value->>'$.id' AS id,"+
    "t.value->>'$.name' AS name,t.value->>'$.status' AS status,t.value->>'$.start' AS start,"+
    "t.value->>'$.end' AS end,r.value->>'$.task' AS prerequisite"+
    " FROM (SELECT i.plan_uuid AS id,p.document"+scope+") i,json_each(i.document,'$.tasks') t,json_each(t.value,'$.prerequisites') r"+
    " WHERE t.value->>'$.retired' IS NULL AND r.value->>'$.workspace'=? AND r.value->>'$.project'=? AND (? IS NULL OR r.value->>'$.task'=?)")
    .bind(email,hostedSpace,row.slug.slice(2),taskId??null,taskId??null).all();
  return {id,revision:row.revision,checkedAt:report.checkedAt,tasks,dependents};
}
