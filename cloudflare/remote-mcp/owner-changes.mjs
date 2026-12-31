import {z} from "zod";
import {taskPriorities} from "../../src/display.mjs";
import {newPlan,editBrief} from "../../src/initiative-actions.mjs";
import {withEvidence} from "./owner-tasks.mjs";
import {patchTask,patchSection} from "./owner-task-edits.mjs";
import {contentEdits,changeContent,connections} from "./owner-content.mjs";
import {memberFields,patchMember} from "./owner-team.mjs";

const text=z.string().max(600),name=z.string().trim().min(1).max(90);
const brief={connections:connections.optional(),name:name.optional(),month:z.string().regex(/^\d{4}-\d{2}$/).optional(),
  endDate:z.iso.date().optional(),domain:z.string().max(80).optional(),objective:text.optional(),
  strategy:text.optional(),target:text.optional(),
  capabilities:z.array(z.enum(["deliverables","outreach"])).min(1).max(2).optional()};
const sectionEdit=z.strictObject({name:z.string().trim().min(1).max(60),previous:z.string().trim().min(1).max(60).optional()});
const request={requestId:z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/).describe("Unique key for this edit. Reuse unchanged on retry."),
  preview:z.boolean().optional().describe("Set true to validate and preview without saving.")};
const unitId=z.uuid().describe("Exact id from business_units_list. Omit to leave the business unit unchanged.");
const unitRevision=z.int().positive().optional().describe("Revision of the selected destination from business_units_list. Omit when clearing.");
const update={...request,id:z.uuid(),revision:z.string().min(1).max(100),
  expectedVersion:z.int().nonnegative().optional().describe("When versionContext is present, copy latestVersion including zero. Checks the latest checkpoint on Current. Never edits history.")};
const task=z.strictObject({id:z.string().min(1).max(100).optional(),name:z.string().trim().min(1).max(120).optional(),
  priority:z.enum(taskPriorities).optional(),
  retireReason:z.string().trim().min(1).max(600).optional(),
  retiredBy:z.string().trim().min(1).max(100).optional().describe("Display name for the retirement record, never an access grant."),
  replacementId:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
  restore:z.literal(true).optional(),
  parentId:z.string().regex(/^[a-zA-Z0-9_-]{0,80}$/).optional().describe("Attach or move under a top-level task. Omit group to inherit its section. Empty string detaches an existing child."),
  kind:z.enum(["work","decision","milestone","estimate","meeting"]).optional().describe("Milestone is stored and returned as decision. Meetings and milestones take one day."),
  lead:z.string().max(80).optional(),sources:z.string().max(600).optional().describe("Operation data sources only."),
  completedOn:z.iso.date().optional(),review:z.enum(["","correct","error"]).optional().describe("Done tasks only. Empty string clears a review."),
  comment:z.string().trim().min(1).max(2000).optional().describe("Append one timestamped comment to the task thread. Omit appendNote. Existing comments and notes are preserved unless notes is explicitly set."),
  start:z.iso.date().optional(),end:z.iso.date().optional(),group:z.string().trim().min(1).max(60).optional(),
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
    {...update,...brief,sectionEdits:z.array(sectionEdit).min(1).max(50).optional()
      .describe("Apply ordered section additions and renames with the brief as one atomic change and one version. RUDI only."),businessUnitId:unitId.nullable().optional().describe("Exact business unit id from business_units_list, or null to clear. Omit to preserve."),
      businessUnitRevision:unitRevision,
      businessUnitAssignmentRevision:z.int().nonnegative().optional().describe("Required when setting or clearing a business unit. Copy from initiatives_read, including zero."),
      status:z.enum(["Paused","Archived","Automatic"]).optional()}],
  ["teams_member_save","First check directory_list. Reuse a human or supervised AI with profileId and exact member.name and type. For a RUDI single-project agent rename, preview with profileId, previous and only member.name and type. Omit profileId for other edits. No access, invitations, notifications or execution.",
    {...update,...memberFields}],
  ["tasks_save","Create with task.name and task.start, plus task.parentId for a subtask. Edit by task.id. Set priority independently of dates. To retire, send only id, retireReason, retiredBy and optional replacementId. Restore with id and restore true. Set task.needs to prerequisite IDs in this initiative, [] to clear, or omit to preserve. Preview shows dependencies and readiness. Read waitingFor before starting. Use task.comment for discussion or task.appendNote for evidence. Assign, reassign or share via task.assignee using exact comma-separated human or supervised agent names from teams_list. Empty string clears. No notifications or execution.",
    {...update,task,activityOutcome:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{7,79}$/).optional().describe("For the supervised manager creating one unassigned work task for an explicitly requested outcome. Reuse across clients.")}],
  ["initiatives_section","Create a section or rename previous, moving its tasks and linked Library items together. Read sections with initiatives_read.",
    {...update,name:z.string().trim().min(1).max(60),previous:z.string().min(1).max(60).optional()}],
  ["initiatives_propose_version","Suggest a named milestone for Current. Include the change and why it matters. The owner can edit, approve or decline in Version history. This does not edit the plan or create a version.",
    {...update,expectedVersion:z.int().nonnegative(),label:z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f]+$/),
      reason:z.string().trim().min(1).max(600).regex(/^[^\x00-\x1f]+$/)}],
  ["tasks_prerequisite","Edit a direct cross-initiative prerequisite on taskId. Use the source initiative UUID and task ID. Remove-unavailable clears only unverifiable direct links. Use tasks_save for local needs.",
    {...update,taskId:z.string().min(1).max(80),operation:z.enum(["add","remove","remove-unavailable"]).optional(),
      prerequisite:z.strictObject({project:z.uuid(),task:z.string().min(1).max(80)}).optional()}],
  ...contentEdits(update)
];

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
    const content=changeContent(name,plan,args);
    if(content)return content;
    if(name==="teams_member_save")return patchMember(plan,args);
    if(name==="initiatives_section")return patchSection(plan,args);
    if(name==="tasks_save"){
      if(args.task.comment!==undefined&&args.task.appendNote!==undefined)
        return {error:"Use comment for the thread or appendNote for notes. Supply one at a time."};
      return patchTask(plan,withEvidence(plan,args.task),read);
    }
    if(name==="initiatives_update"&&args.sectionEdits){
      if(args.status||args.businessUnitId!==undefined)return {error:"Change status or filing separately."};
      let document=row.document;
      for(const edit of args.sectionEdits)document=patchSection(JSON.parse(document),edit).document;
      return Object.keys(brief).some(k=>Object.hasOwn(args,k))?patchBrief(JSON.parse(document),args,document):{document};
    }
    if(name==="initiatives_update"&&args.status){
      if(args.businessUnitId!==undefined||Object.keys(args).some(k=>Object.hasOwn(brief,k)))
        return {error:"Change status separately from brief fields and business units."};
      return {document:row.document,lifecycle:args.status};
    }
    if(name==="initiatives_update")return patchBrief(plan,args,row.document);
  }catch(error){
    if(name==="initiatives_section")return {error:"Choose a unique section name and an existing section to rename."};
    if(name==="tasks_save"){
      if(error.message==="Meetings and milestones use one date."||error.message==="Task data sources require an operation.")return {error:error.message};
      if(args.task?.retireReason!==undefined||args.task?.restore||error.message.includes("retired"))
        return {error:"Retire or restore separately. Check the task, active subtasks, dependencies, replacement, name and reason. Nothing saved."};
      if(error.message==="Completion only")return {error:"Only completed tasks can record a completion date or review."};
      if(error.message.startsWith("These dependencies create a cycle"))
        return {error:"This would create a dependency cycle. Check parent and subtask dependencies. No change saved."};
      if(error.message==="Waiting for prerequisites.")
        return {error:"Work is waiting on a prerequisite or blocked parent. Check waitingFor and prerequisites with tasks_list. No change saved."};
      if(error.message==="This dependency is missing."||error.message==="Invalid dependencies.")
        return {error:"Use distinct, existing task IDs from this initiative in needs. No change saved."};
    }
    if(["documents_save","tasks_document"].includes(name))return {error:"Check Library visibility, task and item IDs. Use HTTPS and choose one existing folder or section."};
    if(name.startsWith("outreach_"))return {error:"Check enabled views, record ID, Team owner, required fields, stage, dates, links and draft message. Nothing saved."};
    if(name==="deliverables_save")return {error:"Check the enabled Deliverables view, ID, owner, date, status and link."};
    if(name==="initiatives_link")return {error:"Use a valid Overview link, existing link ID or in-range move position."};
    if(name==="teams_member_save")return {error:"Use a unique name and type for creation. For edits keep the exact name and type. Agents need an existing human supervisor. Check fields and supply a change."};
    if(name==="tasks_save"&&args.task?.parentId)
      return {error:"Choose a top-level work task in this initiative and the same section. Check dates, assignees, status and inherited prerequisites. No change saved."};
    return {error:"Check the fields, dates, prerequisites and status. Assign each exact Team name once. AI assignees need a human supervisor. No change saved."};
  }
  return {error:"Unknown operation."};
}
