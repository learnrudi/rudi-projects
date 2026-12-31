import {activeTasks} from "../../src/display.mjs";
import {availableTabs,effectiveTabs,hasSchedule} from "../permissions.mjs";
import {overviewFields} from "../workspace-summary.mjs";

const pick=(row,fields)=>Object.fromEntries(fields.filter(k=>typeof row[k]==="string").map(k=>[k,row[k]]));
const titleFields=["name","month","endDate"];
const taskFields=["id","name","status","start","end","kind","parentId","group","priority"];
const memberFields=["name","type","role","teamGroup","supervisor","skills","responsibilities"];

// The caller supplies a row selected by verified email, partition, active plan and
// enabled membership. Return only fields needed by the tool, never the document.
export function projectView(row){
  const plan=JSON.parse(row.document);
  const type=plan.type??"project";
  const allowed=availableTabs({...plan,type});
  const tabs=row.role==="owner"?allowed:effectiveTabs(allowed,row.tabs,row.originalLayout,type);
  if(!tabs.length)return;
  const schedule=hasSchedule(tabs),team=tabs.includes("team"),library=tabs.includes("library");
  const summary={id:row.id,type,...pick(plan,titleFields),role:row.role};
  const overview=tabs.includes("overview")?pick(plan,["objective","strategy","target"]):{};
  const visible=t=>pick(t,team?[...taskFields,"assignee"]:taskFields);
  const tasks=schedule?activeTasks(plan.tasks??[]).map(visible):[];
  const retired=schedule&&row.role==="owner"?(plan.tasks??[]).filter(t=>t.retired).map(t=>({...visible(t),retired:true})):[];
  const people=team?(plan.team??[]).map(t=>pick(t,memberFields)):[];
  // Match the dashboard's explicit sign-in mapping. Display names alone grant nothing.
  const view=overviewFields({...row,scheduled:JSON.stringify(tasks)},people,tabs,schedule);
  return {summary,overview,schedule,team,library,people,tasks:view.tasks,retired,linked:!!view.me,
    documents:library?plan.library:undefined};
}

function page(items,{offset=0,limit=10}){
  return {total:items.length,offset,items:items.slice(offset,offset+limit)};
}

function report(tasks){
  const counts={Planned:0,"In progress":0,Blocked:0,Done:0};
  for(const task of tasks)if(Object.hasOwn(counts,task.status))counts[task.status]++;
  return {total:tasks.length,counts};
}

function libraryItems(view,args){
  const links=new Map();
  if(view.schedule){
    // Filter links before taskId matching and pagination. The document itself stays visible.
    const visible=view.summary.role==="owner"?null:new Set(view.tasks.map(task=>task.id));
    for(const {taskId,documentId} of view.documents?.taskLinks??[]){
      if(visible&&!visible.has(taskId))continue;
      if(!links.has(documentId))links.set(documentId,[]);
      links.get(documentId).push(taskId);
    }
  }
  return (view.documents?.items??[]).filter(item=>
    (!args.taskId||links.get(item.id)?.includes(args.taskId))&&matches(item.title,args.query))
    .map(item=>({...pick(item,["id","title","type","folder"]),kind:item.url?"link":"file",
      ...(view.schedule?{taskIds:links.get(item.id)??[]}:{})}));
}

const matches=(value,query)=>!query||value.toLowerCase().includes(query.toLowerCase());

export function readProject(view,name,args){
  if(!view)return;
  const {summary,overview,schedule,team,library,people,tasks,linked}=view;
  if(name==="projects_read")return {...summary,...overview,views:{schedule,team,library}};
  if(name==="projects_team"&&team)return page(people.filter(p=>!args.type||p.type===args.type),args);
  if(name==="projects_documents"&&library&&(!args.taskId||schedule))return page(libraryItems(view,args),args);
  if(!schedule)return;
  if(name==="projects_report")return report(tasks);
  if(name==="projects_tasks"){
    const rows=args.retired?view.retired:args.taskId?[...tasks,...view.retired]:tasks;
    return page(rows.filter(t=>(!args.status||args.status===t.status)&&
      (!args.taskId||t.id===args.taskId)&&matches(t.name,args.query)),args);
  }
  if(name==="workspace_my_work"&&team){
    if(!linked)return {linked:false};
    return {linked:true,...page(tasks.filter(t=>t.mine&&(!args.kind||args.kind===t.mine)),args)};
  }
}

export async function readTool(source,name,args){
  if(name==="workspace_context")return {workspace:source.name,readOnly:true,synthetic:source.synthetic};
  if(name==="projects_list"){
    const {rows,nextOffset}=await source.list(args.offset??0,args.limit??10);
    return {items:rows.map(projectView).filter(Boolean).map(p=>p.summary),nextOffset};
  }
  const row=await source.get(args.id);
  return row&&readProject(projectView(row),name,args);
}
