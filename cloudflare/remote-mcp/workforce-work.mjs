import {availableTabs} from "../permissions.mjs";
import {validatePlan} from "../../src/plan.mjs";
import {checkAssignment} from "./owner-team.mjs";
import {requireSetup,unique} from "./workforce-review.mjs";

export const hostedSpace="00000000-0000-4000-8000-000000000001";

function appendTasks(item,index,stamp){
  const {spec,plan}=item;
  const inputs=unique(spec.tasks??[],t=>t.key);
  for(const t of inputs.values()){
    const parent=plan.tasks.find(old=>old.id===t.parent)??inputs.get(t.parent);
    requireSetup(!parent?.status||parent.status==="Planned","Add subtasks under a planned parent. Review existing work separately.");
    checkAssignment(plan.team,t.assignee);
    requireSetup(!t.assignee||t.assignee.split(",").every(name=>plan.team.some(m=>m.name===name.trim())),"Select existing Team names for assignments.");
    const prerequisites=(t.requires??[]).map(ref=>{
      const target=index.get(ref.initiative);
      requireSetup(target&&target!==item,"Include the prerequisite initiative, reference an existing one, or defer this task.");
      return {workspace:hostedSpace,project:target.slug.slice(2),task:ref.task};
    });
    const task={id:t.key,name:t.name,kind:t.kind==="milestone"?"decision":t.kind??"work",group:t.group??parent?.group??"Planning",
      start:t.start,end:t.end??t.start,status:"Planned",assignee:t.assignee??"",lead:"",needs:t.needs??[],
      notes:[t.notes,t.criteria&&"Completion criteria\n"+t.criteria].filter(Boolean).join("\n"),
      ...(t.parent?{parentId:t.parent}:{}),...(prerequisites.length?{prerequisites}:{}),
      ...(t.comment?{comments:[{text:t.comment,at:stamp}]}:{})};
    plan.tasks.push(task);
  }
}

function appendDocuments(item){
  const {spec,plan}=item;
  const tabs=availableTabs(plan);
  requireSetup(!spec.documents?.length||tabs.includes("library"),"Library unavailable on this initiative.");
  requireSetup(!spec.deliverables?.length||tabs.includes("deliverables"),"Enable Deliverables first.");
  for(const {key,title,url,existing,tasks=[]} of spec.documents??[]){
    if(existing){
      requireSetup(item.before?.library?.items.some(d=>d.id===key),"Select an existing Library document in this initiative.");
      for(const taskId of tasks){
        const links=plan.library.taskLinks??=[];
        if(!links.some(l=>l.documentId===key&&l.taskId===taskId))links.push({documentId:key,taskId});
      }
      continue;
    }
    const parsed=new URL(url);
    requireSetup(!parsed.username&&!parsed.password,"Use a Library link without credentials.");
    const library=plan.library??={folders:[],items:[]};
    library.items.push({id:key,title,url,folder:""});
    for(const taskId of tasks)(library.taskLinks??=[]).push({documentId:key,taskId});
  }
  for(const {key,...fields} of spec.deliverables??[]){
    checkAssignment(plan.team,fields.owner);
    const {source,reason,...record}=fields;
    plan.deliverables.push({id:key,...record});
  }
}

export function prepareWork(items,stamp){
  const index=unique(items,item=>item.spec.key);
  const tasks=new Map();
  for(const item of items){
    const {spec,plan}=item;
    item.supports=[...unique(spec.supports??[],key=>key).keys()].map(key=>{
      const destination=index.get(key);
      requireSetup(spec.type==="project"&&destination?.spec.type==="operation","Include each supported Operation or defer its setup Project.");
      return destination;
    });
    appendTasks(item,index,stamp);
    appendDocuments(item);
    const checked=validatePlan(plan);
    const prior=item.before?.tasks.length??0;
    plan.tasks.splice(prior,Infinity,...checked.tasks.slice(prior));
    if(spec.deliverables?.length)plan.deliverables.splice(-spec.deliverables.length,Infinity,...checked.deliverables.slice(-spec.deliverables.length));
    for(const task of plan.tasks)if(!task.retired)tasks.set(item.slug+"/"+task.id,{task,item});
  }
  const done=new Set(),visiting=new Set();
  function visit(id){
    if(done.has(id))return;
    requireSetup(!visiting.has(id),"Circular task prerequisite. Review dependencies and parent tasks.");
    const row=tasks.get(id);
    requireSetup(row,"Choose an existing prerequisite task.");
    const {task,item}=row;
    visiting.add(id);
    const parent=item.plan.tasks.find(t=>t.id===task.parentId);
    for(const source of [task,parent].filter(Boolean)){
      for(const key of source.needs)visit(item.slug+"/"+key);
      for(const ref of source.prerequisites??[]){
        const target="w-"+ref.project+"/"+ref.task;
        if(ref.workspace===hostedSpace&&(tasks.has(target)||!item.before?.tasks.includes(source)))visit(target);
      }
    }
    for(const child of item.plan.tasks)if(!child.retired&&child.parentId===task.id)visit(item.slug+"/"+child.id);
    visiting.delete(id);
    done.add(id);
  }
  for(const id of tasks.keys())visit(id);
}
