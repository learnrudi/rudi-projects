import {z} from "zod";
import {newPlan,editBrief,saveTask} from "../../src/initiative-actions.mjs";
import {withEvidence} from "./owner-tasks.mjs";
import {taskReport} from "../../src/task-manager.mjs";
import {unmetPrerequisites} from "../../src/prerequisites.mjs";
import {memberFields,patchMember,checkAssignment} from "./owner-team.mjs";

const text=z.string().max(600),name=z.string().trim().min(1).max(90);
const brief={name:name.optional(),month:z.string().regex(/^\d{4}-\d{2}$/).optional(),
  endDate:z.iso.date().optional(),domain:z.string().max(80).optional(),objective:text.optional(),
  strategy:text.optional(),target:text.optional(),
  capabilities:z.array(z.enum(["deliverables","outreach"])).min(1).max(2).optional()};
const request={requestId:z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/).describe("Unique key for this edit. Reuse unchanged on retry."),
  preview:z.boolean().optional().describe("Set true to validate and preview without saving.")};
const update={...request,id:z.uuid(),revision:z.string().min(1).max(100)};
const task=z.strictObject({id:z.string().min(1).max(100).optional(),name:name.optional(),
  start:z.iso.date().optional(),end:z.iso.date().optional(),group:name.optional(),
  assignee:z.string().max(120).optional().describe("Replace all assignees with exact comma-separated Team names. Empty string clears. Omit to preserve."),
  status:z.enum(["Planned","In progress","Blocked","Done"]).optional(),notes:z.string().max(2000).optional(),
  appendNote:z.string().trim().min(1).max(600).optional().describe("Append evidence on an existing work task. Omit notes. Overflow becomes a comment.")});

export const mutations=[
  ["initiatives_create","Create one private initiative with a manager profile. Outreach is optional and off by default. No invitations or agent execution.",
    {...request,...brief,type:z.enum(["project","campaign","operation"]),name,month:z.string().regex(/^\d{4}-\d{2}$/),
      supervisor:z.string().trim().min(1).max(100).optional()}],
  ["initiatives_update","Patch brief fields or set status alone on a writable initiative. Automatic keeps Operations active and follows task completion elsewhere. Use the latest revision.",
    {...update,...brief,status:z.enum(["Paused","Archived","Automatic"]).optional()}],
  ["teams_member_save","First check directory_list. Reuse a human or supervised AI with profileId and exact member.name and type. Omit profileId for a new identity or a local edit with previous. No access, invitations, notifications or execution.",
    {...update,...memberFields}],
  ["tasks_save","Create with task.name and task.start or edit by task.id. Assign, reassign or share via task.assignee using exact human or supervised agent names from teams_list. Empty string clears. No notifications or execution.",
    {...update,task}]
];

function changedTasks(before,after){
  // Keep all unknown fields and hidden records. Only the supplied task and
  // model-calculated status changes of its parent can change on a task edit.
  const old=new Map(before.tasks.map(t=>[t.id,t]));
  for(const t of after.tasks){
    const prior=old.get(t.id);
    if(!prior||t.status===prior.status||!["Done","In progress"].includes(t.status))continue;
    const report=taskReport(after).tasks.find(entry=>entry.id===t.id);
    if(report.waitingFor.length||unmetPrerequisites(report.prerequisites))
      throw Error("Waiting for prerequisites.");
  }
}

function patchTask(plan,input){
  if(input.id===undefined&&(!input.name||!input.start))throw Error("Missing new task fields.");
  if(input.id!==undefined&&Object.keys(input).length===1)throw Error("Empty edit.");
  checkAssignment(plan.team,input.assignee);
  const next=saveTask({...plan,library:undefined},input);
  const ids=new Set(plan.tasks.map(t=>t.id));
  const taskId=input.id??next.tasks.find(task=>!ids.has(task.id))?.id;
  if(!taskId)throw Error("Task unavailable.");
  const normalized=new Map(next.tasks.map(t=>[t.id,t]));
  const tasks=plan.tasks.map(previous=>{
    const current=normalized.get(previous.id);
    if(!current)throw Error("Missing task.");
    if(previous.id!==taskId&&previous.status===current.status&&previous.group===current.group)return previous;
    const result={...previous};
    if(taskId===previous.id&&input.comments)result.comments=input.comments;
    for(const key of ["name","start","end","assignee","notes","group","status"]){
      if((taskId===previous.id&&key in input)||key==="group"||key==="status")result[key]=current[key];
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
  changedTasks(plan,updated);
  return {taskId,document:JSON.stringify(updated)};
}

function patchBrief(plan,args){
  const keys=Object.keys(args).filter(k=>Object.hasOwn(brief,k));
  if(!keys.length)throw Error("Empty edit.");
  const validated=editBrief({...plan,library:undefined},args);
  const updated={...plan};
  if(args.capabilities)keys.push("tabs","prospects","sequences","deliverables");
  for(const key of keys){
    if(key in validated){
      if(["prospects","sequences","deliverables"].includes(key)&&plan[key])continue;
      updated[key]=validated[key];
    }else if(Object.hasOwn(brief,key))delete updated[key];
  }
  return {document:JSON.stringify(updated)};
}

export function prepareChange(name,row,args){
  try{
    if(name==="initiatives_create")return {document:JSON.stringify(newPlan(args))};
    const plan=JSON.parse(row.document);
    if(name==="teams_member_save")return patchMember(plan,args);
    if(name==="tasks_save")return patchTask(plan,withEvidence(plan,args.task));
    if(name==="initiatives_update"&&args.status){
      if(Object.keys(args).some(k=>Object.hasOwn(brief,k)))return {error:"Change status separately from brief fields."};
      return {document:row.document,lifecycle:args.status};
    }
    if(name==="initiatives_update")return patchBrief(plan,args);
  }catch{
    if(name==="teams_member_save")return {error:"Use a unique name and type for creation. For edits keep the exact name and type. Agents need an existing human supervisor. Check fields and supply a change."};
    return {error:"Check the fields, dates, prerequisites and status. Assign each exact Team name once. AI assignees need a human supervisor. No change saved."};
  }
  return {error:"Unknown operation."};
}
