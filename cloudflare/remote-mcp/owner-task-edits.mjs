import {saveTask} from "../../src/initiative-actions.mjs";
import {editSection} from "../../src/plan.mjs";
import {taskReport} from "../../src/task-manager.mjs";
import {unmetPrerequisites} from "../../src/prerequisites.mjs";
import {checkAssignment} from "./owner-team.mjs";

// Hosted Library rows can carry storage metadata outside the portable model.
export function patchSection(plan,{name,previous}){
  const {sections}=editSection({...plan,library:undefined},name,previous);
  const next={...plan,sections};
  if(previous!==undefined){
    next.tasks=plan.tasks.map(t=>t.group===previous?{...t,group:name}:t);
    if(plan.library)next.library={...plan.library,items:plan.library.items.map(d=>d.section===previous?{...d,section:name}:d)};
  }
  return {document:JSON.stringify(next)};
}

function changedTasks(before,after,read){
  // Keep all unknown fields and hidden records. Only the supplied task and
  // model-calculated status changes of its parent can change on a task edit.
  const old=new Map(before.tasks.map(t=>[t.id,t]));
  const advancing=after.tasks.filter(t=>!t.retired&&t.status!==old.get(t.id)?.status&&["Done","In progress"].includes(t.status));
  if(!advancing.length)return;
  const reports=new Map(taskReport(after,new Date(),read).tasks.map(t=>[t.id,t]));
  for(const t of advancing){
    const report=reports.get(t.id);
    // Completing the last child can change a blocked parent's calculated status.
    if(old.get(t.parentId)?.status==="Blocked"||report.waitingFor.length||unmetPrerequisites(report.prerequisites))
      throw Error("Waiting for prerequisites.");
  }
}

export function patchTask(plan,input,read){
  if(input.parentId===""&&!input.id)throw Error("Detach an existing task.");
  if(input.kind==="milestone")input={...input,kind:"decision"};
  if(input.id===undefined&&(!input.name||!input.start))throw Error("Missing new task fields.");
  if(input.id!==undefined&&Object.keys(input).length===1)throw Error("Empty edit.");
  checkAssignment(plan.team,input.assignee);
  const next=saveTask({...plan,library:undefined},input);
  // A thread-only edit must not materialize sections or normalize older task metadata.
  if(input.id&&input.comments&&Object.keys(input).length===2){
    const tasks=plan.tasks.map(t=>t.id===input.id?{...t,comments:input.comments}:t);
    return {taskId:input.id,document:JSON.stringify({...plan,tasks})};
  }
  const ids=new Set(plan.tasks.map(t=>t.id));
  const taskId=input.id??next.tasks.find(task=>!ids.has(task.id))?.id;
  if(!taskId)throw Error("Task unavailable.");
  const normalized=new Map(next.tasks.map(t=>[t.id,t]));
  const saved=normalized.get(taskId);
  if((input.completedOn||input.review)&&
    (saved.status!=="Done"||input.completedOn&&!saved.completedOn||input.review&&!saved.review))throw Error("Completion only");
  const tasks=plan.tasks.map(previous=>{
    const current=normalized.get(previous.id);
    if(!current)throw Error("Missing task.");
    if(previous.id!==taskId&&previous.id!==input.parentId&&previous.resumeStatus===current.resumeStatus&&previous.status===current.status&&previous.group===current.group)return previous;
    const result={...previous};
    if(taskId===previous.id&&input.comments)result.comments=input.comments;
    for(const key of ["name","start","end","assignee","notes","group","status","needs","kind","lead","sources","parentId"]){
      if((taskId===previous.id&&key in input)||key==="group"||key==="status"){
        if(key in current)result[key]=current[key];
        else delete result[key];
      }
    }
    if(previous.id===taskId){
      for(const key of ["priority","retired","retirementHistory"]){
        if(key in current)result[key]=current[key];
        else delete result[key];
      }
    }
    for(const key of ["lastOpen","completedOn","review","resumeStatus"]){
      if(key in current)result[key]=current[key];
      else delete result[key];
    }
    return result;
  });
  if(!input.id)tasks.push(normalized.get(taskId));
  const updated={...plan,tasks};
  if(next.sections)updated.sections=next.sections;
  changedTasks(plan,updated,read);
  return {taskId,document:JSON.stringify(updated)};
}
