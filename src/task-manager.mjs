import {activeTasks,byPriority} from "./display.mjs";
import {prerequisiteStates,unmetPrerequisites} from "./prerequisites.mjs";

// Only plan facts appropriate for a progress report cross this boundary.
// The input is a validated plan. Never pass through notes, files or agent prompts.
// `read` looks up prerequisites in other projects. Without it they count as unavailable.
export function taskReport(plan,now=new Date(),read,otherTasks=[]){
  if(!["project","campaign","role"].includes(plan.type))throw Error("Unknown plan type.");
  const owners=plan.team.filter(m=>m.type==="human"&&m.access?.role==="owner");
  const supervisor=owners.length===1?owners[0].name:null;
  const index=new Map(plan.tasks.map(t=>[t.id,t]));
  for(const task of otherTasks)if(!index.has(task.id))index.set(task.id,task);
  const counts={Done:0,"In progress":0,Blocked:0,Planned:0};
  const tasks=activeTasks(plan.tasks).map(task=>{
    const {id,name,status,assignee,kind,start,end,needs,parentId,comments}=task;
    counts[status]++;
    const parent=index.get(parentId);
    // A child inherits the parent's external prerequisites. The parent can
    // itself depend on the child, which must not make the child wait on itself.
    const dependencies=new Set([...needs,...(parent?.needs??[])]);
    dependencies.delete(id);
    if(parent?.status==="Blocked")dependencies.add(parentId);
    const waitingFor=[...dependencies].filter(key=>index.get(key).status!=="Done");
    const prerequisites=prerequisiteStates(task,parent,read,now);
    return {id,name,status,assignee,kind,start,end,parentId,...(task.priority?{priority:task.priority}:{}),needs:[...needs],waitingFor,
      commentCount:comments?.length??0,ready:status==="Planned"&&!waitingFor.length&&!unmetPrerequisites(prerequisites),
      ...(prerequisites.length?{prerequisites}:{})};
  });
  const team=plan.team.map(({name,type,role,supervisor})=>({name,type,role,supervisor}));
  const outputs=plan.capabilities&&!plan.capabilities.includes("deliverables")?[]:plan.deliverables??[];
  const deliverables=outputs.map(({id,name,owner,due,status})=>({id,name,owner,due,status}));
  const unresolved=tasks.filter(t=>t.status!=="Done");
  const attention={
    blockers:tasks.filter(t=>t.status==="Blocked").map(t=>t.id),
    decisions:unresolved.filter(t=>t.kind==="decision").map(t=>t.id),
    waiting:unresolved.filter(t=>t.waitingFor.length||unmetPrerequisites(t.prerequisites)).map(t=>t.id),
    ready:unresolved.filter(t=>t.ready).sort((a,b)=>byPriority(a,b)||a.start.localeCompare(b.start)).map(t=>t.id),
    unsupervised:team.filter(m=>m.type==="agent"&&!m.supervisor).map(m=>m.name),
    reviews:deliverables.filter(d=>d.status==="In review"||d.status==="Blocked").map(d=>d.id)
  };
  return {project:plan.name,type:plan.type,source:plan.type+" snapshot",checkedAt:now.toISOString(),supervisor,
    counts,total:tasks.length,attention,tasks,team,deliverables};
}

// Reading another project again is not a change to this one.
const linkFacts=row=>JSON.stringify(row.prerequisites?.map(({checkedAt,revision,...item})=>item));
const reported=row=>JSON.stringify({...row,prerequisites:linkFacts(row)});
// Compare only the reported fields. An edit to a private note can change the
// revision without producing any activity that belongs in a report.
export function reportChanges(before,after){
  if(before.id!==after.id||before.planId!==after.planId||before.planUuid!==after.planUuid||
     before.type!==after.type||before.project!==after.project||before.supervisor!==after.supervisor){
    throw Error("Project or supervisor changed. Confirm the selection before checking again.");
  }
  const changes=[];
  for(const section of ["tasks","team","deliverables"]){
    const key=section==="team"?"name":"id";
    const previous=new Map(before[section].map(row=>[row[key],row]));
    for(const row of after[section]){
      const old=previous.get(row[key]);
      if(!old)changes.push({section,id:row[key],name:row.name,change:"added"});
      else if(reported(old)!==reported(row)){
        const change=old.status!==row.status?old.status+" → "+row.status:
          row.commentCount>old.commentCount?"new comment":linkFacts(old)!==linkFacts(row)?"prerequisite changed":"updated";
        changes.push({section,id:row[key],name:row.name,change});
      }
      previous.delete(row[key]);
    }
    for(const row of previous.values())changes.push({section,id:row[key],name:row.name,change:"removed"});
  }
  return changes;
}

export const checkMinutes=[1,5,10,15,30,60,1440,10080];
