export {localFlows} from "./workflows.mjs";
import {createPlan,validatePlan,withCapabilities,updateTask,changeRetirement} from "./plan.mjs";

// Set defaults only at creation. Missing capabilities on saved campaigns mean legacy outreach.
export function newPlan(args){
  const type=args.type==="operation"?"role":args.type;
  const plan=createPlan(args.name,args.month,type,args.supervisor);
  return editBrief(plan,type==="campaign"&&args.capabilities===undefined
    ?{...args,capabilities:["deliverables"]}:args);
}

export function editBrief(plan,args){
  if(plan.type==="role"&&args.endDate!==undefined)throw Error("Operations continue without a finish date.");
  const patch={};
  for(const k of ["name","objective","strategy","target","month","endDate","domain"])if(k in args)patch[k]=args[k];
  if(args.connections!==undefined){
    if(!Object.keys(args.connections).length)throw Error("Specify connectors or sources.");
    patch.connections={...plan.connections,...args.connections};
  }
  const source=args.capabilities===undefined?plan:withCapabilities(plan,args.capabilities);
  return validatePlan({...source,...patch});
}

export function saveTask(plan,input){
  const old=plan.tasks.find(t=>t.id===input.id);
  if(input.id!==undefined&&!old)throw Error("Unknown task ID.");
  if("retired" in input||"retirementHistory" in input)throw Error("Use retireReason or restore.");
  const lifecycle=["retireReason","retiredBy","replacementId","restore"];
  if(lifecycle.some(key=>key in input)){
    if(Object.keys(input).some(key=>key!=="id"&&!lifecycle.includes(key)))throw Error("Retire or restore separately from other edits.");
    const next=changeRetirement(plan,input.id,input);
    if(input.restore)checkNewWaits(plan,next);
    return next;
  }
  const task={id:crypto.randomUUID(),group:"Planning",status:"Planned",kind:"work",assignee:"",lead:"",notes:"",needs:[],end:input.start,...old,...input};
  if(input.parentId && input.group===undefined){
    const parent=plan.tasks.find(t=>t.id===input.parentId);
    if(parent)task.group=parent.group;
  }
  if(input.assignee&&input.assignee.split(",").some(n=>!plan.team.some(m=>m.name===n.trim())))
    throw Error("Add the team member before assigning work.");
  const next=updateTask(plan,task);
  if(input.needs!==undefined||input.parentId!==undefined)checkNewWaits(plan,next);
  return next;
}

// What each task waits for: its own and its parent's dependencies, and a parent for its subtasks.
export function waitingIndex(plan){
  const tasks=new Map(plan.tasks.map(t=>[t.id,t])),index=new Map();
  for(const task of plan.tasks){
    if(task.retired)continue;
    const parent=tasks.get(task.parentId);
    const local=new Set([...task.needs,...(parent?.needs??[])]);
    local.delete(task.id);
    index.set(task.id,{local,refs:[...(task.prerequisites??[]),...(parent?.prerequisites??[])]});
  }
  for(const task of plan.tasks)if(!task.retired)index.get(task.parentId)?.local.add(task.id);
  return index;
}

// An explicit dependency can close a loop through parent rollups or
// inherited prerequisites even when the direct needs arrays are acyclic.
// Check only added edges so an unrelated edit can still repair a legacy plan.
function checkNewWaits(before,after){
  const old=waitingIndex(before),current=waitingIndex(after);
  for(const [id,{local}] of current){
    const added=[...local].filter(key=>!old.get(id)?.local.has(key));
    const seen=new Set();
    while(added.length){
      const next=added.pop();
      if(next===id)throw Error("These dependencies create a cycle through a parent or subtask.");
      if(seen.has(next))continue;
      seen.add(next);
      for(const key of current.get(next).local)added.push(key);
    }
  }
}
