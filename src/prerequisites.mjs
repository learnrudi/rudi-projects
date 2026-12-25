// A prerequisite is a task or milestone in another project that must finish first.
// The dependent task saves three IDs and nothing else about it. Names, dates and
// status come from a fresh read of the other project, never from this plan. These are
// unrelated to plan.links, the web links on Overview.
import {nextOpenTask} from "./display.mjs";
import {localDay} from "./weekly.mjs";

const workspaceId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// An open page asks again well within this time. An older answer never releases work.
export const prerequisiteAge=120000;
export const prerequisiteKey=({workspace,project,task})=>[workspace,project,task].join("/");
export const hasPrerequisites=task=>!!(task?.prerequisites?.length||task?.hiddenPrerequisites);
export const planHasPrerequisites=plan=>plan.tasks.some(hasPrerequisites);

// hiddenPrerequisites marks a copy made for someone who may not see the saved IDs.
export function prerequisiteFields({prerequisites=[],hiddenPrerequisites}){
  if(!Array.isArray(prerequisites)||hiddenPrerequisites!==undefined&&hiddenPrerequisites!==true)
    throw Error("Invalid prerequisites.");
  const saved=prerequisites.map(item=>{
    const {workspace,project,task}=item??{};
    if(typeof workspace!=="string"||!workspaceId.test(workspace)||typeof project!=="string"||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(project)||
      typeof task!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(task))throw Error("Invalid prerequisite in another project.");
    return {workspace,project,task};
  });
  if(new Set(saved.map(prerequisiteKey)).size!==saved.length)throw Error("That task is already linked.");
  return {...(saved.length?{prerequisites:saved}:{}),...(hiddenPrerequisites?{hiddenPrerequisites}:{})};
}

// The one calculation behind reports, inboxes, readiness and the editor. A subtask
// inherits its parent's prerequisites, as it does with dependencies inside the plan.
// `read` returns the current record for three IDs, or nothing when it cannot vouch for one.
export function prerequisiteStates(task,parent,read,now=new Date()){
  const own=task.prerequisites??[],keys=new Set(own.map(prerequisiteKey));
  const above=(parent?.prerequisites??[]).filter(ref=>!keys.has(prerequisiteKey(ref)));
  const today=localDay(now),states=[];
  const missing={own:!!task.hiddenPrerequisites,above:!!parent?.hiddenPrerequisites};
  for(const [group,refs] of [["own",own],["above",above]])for(const ref of refs){
    const found=read?.(ref);
    if(!found||!(Math.abs(now-Date.parse(found.checkedAt))<=prerequisiteAge)){missing[group]=true;continue}
    const {projectName,name,kind,status,owner,start,due,revision,checkedAt}=found;
    const met=status==="Done";
    const state=met?"Complete":due<today?"Overdue":task.start<=today?"Blocked":"Waiting";
    states.push({...ref,projectName,name,kind,status,owner,start,due,state,met,
      ...(!met&&due>=task.start?{warning:"Due "+due+". This work starts "+task.start+"."}:{}),
      revision,checkedAt,...(group==="above"?{inherited:true}:{})});
  }
  // One generic entry, whatever the reason and however many there are.
  if(missing.own||missing.above)states.push({state:"Unavailable",met:false,...(missing.own?{}:{inherited:true})});
  return states;
}
export const unmetPrerequisites=states=>!!states?.some(item=>!item.met);

// Agent output carries what a fresh read found, never the saved IDs of something unreadable.
export function resolvePrerequisites(plan,read,now=new Date()){
  const index=new Map(plan.tasks.map(t=>[t.id,t]));
  return {...plan,tasks:plan.tasks.map(task=>{
    const states=prerequisiteStates(task,index.get(task.parentId),read,now);
    if(!states.length)return task;
    const {hiddenPrerequisites,...rest}=task;
    return {...rest,prerequisites:states};
  })};
}

// Copies for anyone but a hosted plan's owner. The mark keeps the work on hold and says
// nothing about the other project, or how many there are.
export function hidePrerequisites(tasks){
  return tasks.map(task=>{
    if(!hasPrerequisites(task))return task;
    const {prerequisites,...rest}=task;
    return {...rest,hiddenPrerequisites:true};
  });
}
// A host that cannot read other projects never adds, changes or removes a link by saving.
// The owner's Undo can bring back a deleted task with its links. Anyone else would lose a
// link without knowing, so their save returns null when a linked task is gone.
export function keepPrerequisites(saved,next,owner){
  const before=new Map(saved.map(t=>[t.id,t])),kept=new Set(next.map(t=>t.id));
  if(!owner&&saved.some(t=>hasPrerequisites(t)&&!kept.has(t.id)))return null;
  return next.map(task=>{
    const {prerequisites,hiddenPrerequisites}=before.get(task.id)??(owner?task:{});
    return {...task,prerequisites,hiddenPrerequisites};
  });
}
// A reviewed page never mentions a link. It only skips held work when it suggests what is next.
export function reviewedNext(rows,plan){
  const index=new Map(plan.tasks.map(t=>[t.id,t]));
  const held=({id})=>hasPrerequisites(index.get(id))||hasPrerequisites(index.get(index.get(id)?.parentId));
  const shown=nextOpenTask(rows);
  return shown&&held(shown)?{next:nextOpenTask(rows,rows,held)?.id??null}:{};
}
