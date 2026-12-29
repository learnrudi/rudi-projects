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
const unitId=z.uuid().describe("Exact id from business_units_list. Omit to leave the business unit unchanged.");
const unitRevision=z.int().positive().optional().describe("Revision of the selected destination from business_units_list. Omit when clearing.");
const update={...request,id:z.uuid(),revision:z.string().min(1).max(100)};
const task=z.strictObject({id:z.string().min(1).max(100).optional(),name:name.optional(),
  parentId:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional().describe("Create only. Use a top-level work task ID from this initiative. Omit group to inherit its section."),
  comment:z.string().trim().min(1).max(2000).optional().describe("Append one timestamped comment to the task thread. Omit appendNote. Existing comments and notes are preserved unless notes is explicitly set."),
  start:z.iso.date().optional(),end:z.iso.date().optional(),group:name.optional(),
  assignee:z.string().max(120).optional().describe("Replace all assignees with exact comma-separated Team names. Empty string clears. Omit to preserve."),
  needs:z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)).max(64).optional().describe("Replace all local dependencies with exact task IDs from this initiative. Use [] to clear. Omit to preserve. Check waitingFor on tasks_list before starting work."),
  status:z.enum(["Planned","In progress","Blocked","Done"]).optional(),notes:z.string().max(2000).optional(),
  appendNote:z.string().trim().min(1).max(600).optional().describe("Append evidence on an existing work task. Omit notes. Overflow becomes a comment.")});

export const mutations=[
  ["initiatives_create","Check directory_list first. Create one private initiative with a manager profile. Supply supervisorProfileId for an existing human. Outreach is optional and off by default. No invitations or agent execution.",
    {...request,...brief,businessUnitId:unitId.optional(),businessUnitRevision:unitRevision,type:z.enum(["project","campaign","operation"]),name,month:z.string().regex(/^\d{4}-\d{2}$/),
      supervisor:z.string().trim().min(1).max(100).optional(),
      supervisorProfileId:z.uuid().optional().describe("Exact existing human supervisor ID from directory_list."),
      managerProfileId:z.uuid().optional().describe("Choose one matching built-in manager ID if there are multiple profiles.")}],
  ["initiatives_update","Brief edits require writable. In RUDI use canAssignBusinessUnit for unit-only edits and canChangeStatus for status alone, even when writable is false. Automatic follows task completion for projects and campaigns. Operations stay active. Use the latest revision.",
    {...update,...brief,businessUnitId:unitId.nullable().optional().describe("Exact business unit id from business_units_list, or null to clear. Omit to preserve."),
      businessUnitRevision:unitRevision,
      businessUnitAssignmentRevision:z.int().nonnegative().optional().describe("Required when setting or clearing a business unit. Copy from initiatives_read, including zero."),
      status:z.enum(["Paused","Archived","Automatic"]).optional()}],
  ["teams_member_save","First check directory_list. Reuse a human or supervised AI with profileId and exact member.name and type. Omit profileId for a new identity or a local edit with previous. No access, invitations, notifications or execution.",
    {...update,...memberFields}],
  ["tasks_save","Create with task.name and task.start, plus task.parentId for a subtask. Edit by task.id. Set task.needs to prerequisite IDs in this initiative, [] to clear, or omit to preserve. Preview shows dependencies and readiness. Read waitingFor before starting. Use task.comment for discussion or task.appendNote for evidence. Assign, reassign or share via task.assignee using exact comma-separated human or supervised agent names from teams_list. Empty string clears. No notifications or execution.",
    {...update,task}]
];

function changedTasks(before,after,read){
  // Keep all unknown fields and hidden records. Only the supplied task and
  // model-calculated status changes of its parent can change on a task edit.
  const old=new Map(before.tasks.map(t=>[t.id,t]));
  const advancing=after.tasks.filter(t=>t.status!==old.get(t.id)?.status&&["Done","In progress"].includes(t.status));
  if(!advancing.length)return;
  const reports=new Map(taskReport(after,new Date(),read).tasks.map(t=>[t.id,t]));
  for(const t of advancing){
    const report=reports.get(t.id);
    // Completing the last child can change a blocked parent's calculated status.
    if(old.get(t.parentId)?.status==="Blocked"||report.waitingFor.length||unmetPrerequisites(report.prerequisites))
      throw Error("Waiting for prerequisites.");
  }
}

function patchTask(plan,input,read){
  if(input.parentId!==undefined&&input.id!==undefined)
    return {error:"Use parentId only when creating a subtask. An existing task keeps its parent."};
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
  const tasks=plan.tasks.map(previous=>{
    const current=normalized.get(previous.id);
    if(!current)throw Error("Missing task.");
    if(previous.id!==taskId&&previous.id!==input.parentId&&previous.status===current.status&&previous.group===current.group)return previous;
    const result={...previous};
    if(taskId===previous.id&&input.comments)result.comments=input.comments;
    for(const key of ["name","start","end","assignee","notes","group","status","needs"]){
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
  changedTasks(plan,updated,read);
  return {taskId,document:JSON.stringify(updated)};
}

function patchBrief(plan,args,document){
  const keys=Object.keys(args).filter(k=>Object.hasOwn(brief,k));
  if(!keys.length){
    if(args.businessUnitId!==undefined)return {document};
    throw Error("Empty edit.");
  }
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

export function prepareChange(name,row,args,read){
  try{
    if(name==="initiatives_create")return {document:JSON.stringify(newPlan(args))};
    const plan=JSON.parse(row.document);
    if(name==="teams_member_save")return patchMember(plan,args);
    if(name==="tasks_save"){
      if(args.task.comment!==undefined&&args.task.appendNote!==undefined)
        return {error:"Use comment for the thread or appendNote for notes. Supply one at a time."};
      return patchTask(plan,withEvidence(plan,args.task),read);
    }
    if(name==="initiatives_update"&&args.status){
      if(args.businessUnitId!==undefined||Object.keys(args).some(k=>Object.hasOwn(brief,k)))
        return {error:"Change status separately from brief fields and business units."};
      return {document:row.document,lifecycle:args.status};
    }
    if(name==="initiatives_update")return patchBrief(plan,args,row.document);
  }catch(error){
    if(name==="tasks_save"){
      if(error.message.startsWith("These dependencies create a cycle"))
        return {error:"This would create a dependency cycle. Check parent and subtask dependencies. No change saved."};
      if(error.message==="Waiting for prerequisites.")
        return {error:"Work is waiting on a prerequisite or blocked parent. Check waitingFor and prerequisites with tasks_list. No change saved."};
      if(error.message==="This dependency is missing."||error.message==="Invalid dependencies.")
        return {error:"Use distinct, existing task IDs from this initiative in needs. No change saved."};
    }
    if(name==="teams_member_save")return {error:"Use a unique name and type for creation. For edits keep the exact name and type. Agents need an existing human supervisor. Check fields and supply a change."};
    if(name==="tasks_save"&&args.task?.parentId)
      return {error:"Choose a top-level work task in this initiative and the same section. Check dates, assignees, status and inherited prerequisites. No change saved."};
    return {error:"Check the fields, dates, prerequisites and status. Assign each exact Team name once. AI assignees need a human supervisor. No change saved."};
  }
  return {error:"Unknown operation."};
}
