export {localFlows} from "./workflows.mjs";
import {createPlan,validatePlan,withCapabilities,updateTask} from "./plan.mjs";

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
  const task={id:crypto.randomUUID(),group:"Planning",status:"Planned",kind:"work",assignee:"",lead:"",notes:"",needs:[],end:input.start,...old,...input};
  if(input.parentId && input.group===undefined){
    const parent=plan.tasks.find(t=>t.id===input.parentId);
    if(parent)task.group=parent.group;
  }
  if(input.assignee&&input.assignee.split(",").some(n=>!plan.team.some(m=>m.name===n.trim())))
    throw Error("Add the team member before assigning work.");
  return updateTask(plan,task);
}
