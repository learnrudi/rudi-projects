import {hasWorkView,visibleDocument} from "./permissions.mjs";
import {keepPrerequisites} from "../src/prerequisites.mjs";
import {retainTaskLinks} from "../src/plan.mjs";
import {decompose} from "./storage.mjs";

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// An initiative manager edits only the fields behind the assigned views.
// Merge into the server copy, retaining private workflow, access and source data.
export async function managedPlan(project,tabs,next,online=false){
  const plan=JSON.parse(project.document);
  const visible=JSON.parse(visibleDocument(project.document,tabs));
  const input=JSON.parse(next.document);
  const allowed=new Set();
  if(tabs.includes("overview"))for(const key of ["name","month","endDate","objective","strategy","target","links"])allowed.add(key);
  if(tabs.includes("team"))allowed.add("team");
  if(tabs.includes("library"))allowed.add("library");
  if(hasWorkView(tabs)){
    allowed.add("tasks");
    allowed.add("sections");
  }
  for(const key of new Set([...Object.keys(input),...Object.keys(visible)])){
    if(same(input[key],visible[key]))continue;
    if(!allowed.has(key))return;
    if(key==="tasks"){
      const tasks=keepPrerequisites(plan.tasks,input.tasks,false);
      if(!tasks)return;
      const sources=new Map(plan.tasks.map(t=>[t.id,t.sourceLabels]));
      for(const task of tasks){
        if(task.sourceLabels&&!same(task.sourceLabels,sources.get(task.id)))return;
        if(sources.get(task.id))task.sourceLabels=sources.get(task.id);
      }
      plan.tasks=tasks;
      continue;
    }
    if(key==="team"){
      const grants=plan.team.filter(person=>person.access);
      if(input.team.some(person=>person.access))return;
      for(const person of grants){
        const existing=input.team.find(p=>p.name===person.name&&p.type===person.type);
        if(!existing)return;
        existing.access=person.access;
      }
    }
    if(key==="library"&&!hasWorkView(tabs)&&plan.library?.taskLinks){
      if(!input.library)return;
      input.library.taskLinks=plan.library.taskLinks;
    }
    if(input[key]===undefined)delete plan[key];
    else plan[key]=input[key];
  }
  if(plan.library)plan.library=retainTaskLinks(plan.library,plan.tasks);
  const merged=await decompose(plan,project.slug,plan.type??"project",online,true);
  return {...merged,files:next.files};
}
