// Refuse a save that would leave work waiting on itself through other projects.
// validatePlan covers dependencies inside one plan. Only a plan that itself waits on
// another project can be part of a longer loop, so every other save skips this check.
import {hostname} from "node:os";
import {readFileSync,statSync} from "node:fs";
import {planHasPrerequisites,prerequisiteKey} from "./prerequisites.mjs";
import {PrerequisiteError} from "./folder-identity.mjs";

// What each task waits for: its own and its parent's dependencies, and a parent for its subtasks.
export function waitingIndex(plan){
  const tasks=new Map(plan.tasks.map(t=>[t.id,t])),index=new Map();
  for(const task of plan.tasks){
    const parent=tasks.get(task.parentId);
    const local=new Set([...task.needs,...(parent?.needs??[])]);
    local.delete(task.id);
    index.set(task.id,{local,refs:[...(task.prerequisites??[]),...(parent?.prerequisites??[])]});
  }
  for(const task of plan.tasks)index.get(task.parentId)?.local.add(task.id);
  return index;
}
const edges=entry=>entry?[...entry.local,...entry.refs.map(prerequisiteKey)]:[];

export function addedPrerequisites(before,after){
  const saved=new Map(before?.tasks.map(t=>[t.id,new Set((t.prerequisites??[]).map(prerequisiteKey))]));
  return after.tasks.flatMap(task=>(task.prerequisites??[])
    .filter(ref=>!saved.get(task.id)?.has(prerequisiteKey(ref))));
}

export function newDependencies(before,after){
  if(!planHasPrerequisites(after))return [];
  const old=before?waitingIndex(before):new Map();
  return [...waitingIndex(after)].filter(([id,entry])=>{
    const known=new Set(edges(old.get(id)));
    return edges(entry).some(key=>!known.has(key));
  }).map(([id])=>id);
}

// `load` returns a project's folder ID and index, or null when it is missing or cannot be read.
function reach(project,task,load){
  const seen=new Set(),unknown=new Set(),queue=[[project,task]];
  while(queue.length){
    const [name,id]=queue.pop(),key=name+"/"+id;
    if(seen.has(key))continue;
    seen.add(key);
    const entry=load(name)?.index.get(id);
    if(!entry)continue; // A deleted task waits for nothing. Its plan is checked if it returns.
    for(const next of entry.local)queue.push([name,next]);
    for(const ref of entry.refs){
      if(load(ref.project)?.workspace===ref.workspace)queue.push([ref.project,ref.task]);
      else unknown.add(prerequisiteKey(ref));
    }
  }
  return {seen,unknown};
}

// `known` says whether this session has seen a task saved before, such as one Undo brings back.
export function refuseCycles({id,workspace,before,after,changed,known,load}){
  const own=plan=>{
    const entry={workspace,index:waitingIndex(plan)};
    return name=>name===id?entry:load(name);
  };
  const next=own(after);
  for(const task of after.tasks)for(const ref of task.prerequisites??[]){
    if(next(ref.project)?.workspace!==ref.workspace)continue;
    const {seen}=reach(ref.project,ref.task,next);
    if([task,...after.tasks.filter(t=>t.parentId===task.id)].some(t=>seen.has(id+"/"+t.id)))
      throw new PrerequisiteError("These dependencies create a cycle across projects.");
  }
  // Other projects may already wait on a saved or returning task. It must not start waiting
  // on something that cannot be followed, because that could close a loop unseen. Nothing
  // can wait on a new task yet.
  const previous=before&&own(before);
  for(const taskId of changed){
    if(before&&!known(taskId))continue;
    const old=previous?reach(id,taskId,previous).unknown:new Set();
    for(const key of reach(id,taskId,next).unknown)if(!old.has(key))
      throw new PrerequisiteError("This work would wait on a project that can't be checked for cycles. Make that project available, or remove the link to it first.");
  }
}

// Each save already holds a lock on its own plan. A save that adds dependencies says so in
// that lock before it reads the other plans. Of two such saves, the later one always sees
// either the earlier lock or its finished plan, so they cannot both close a loop.
export const dependencyLock=()=>JSON.stringify({saving:"dependencies",host:hostname(),pid:process.pid});
export function addingDependencies(lock){
  let raw,age;
  try{raw=readFileSync(lock,"utf8");age=Date.now()-statSync(lock).mtimeMs}
  catch(error){if(error.code==="ENOENT")return false;throw error}
  if(raw==="saving")return false;
  let holder;
  try{holder=JSON.parse(raw)}catch{return age<60000}
  if(holder?.host!==hostname()||!Number.isSafeInteger(holder.pid)||holder.pid<1)return true;
  // A crashed save cannot finish. Its lock still protects its own plan, as before.
  try{process.kill(holder.pid,0);return true}catch(error){return error.code==="EPERM"}
}
