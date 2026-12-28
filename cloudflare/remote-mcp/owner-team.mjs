import {z} from "zod";
import {validatePlan,memberTasks} from "../../src/plan.mjs";

const person=z.string().min(1).max(100).regex(/^[^,]+$/);
export const memberFields={
  profileId:z.uuid().optional().describe("Reuse an existing directory_list profile on creation only. Match member.name and member.type exactly. Set local role and agent supervision separately."),
  previous:person.optional().describe("Edit this exact existing name. Omit for creation."),
  member:z.strictObject({
    name:person.describe("Unique name without commas. Keep unchanged when editing."),
    type:z.enum(["human","agent"]).optional().describe("Required for creation. Cannot change."),
    role:z.string().max(120).optional(),teamGroup:z.string().max(80).optional(),
    skills:z.string().max(600).optional().describe("Agent skill labels separated by · with spaces."),
    supervisor:person.optional().describe("Exact name of the human supervising this agent.")
  })
};
export const inboxFields={id:z.uuid(),name:person,offset:z.int().min(0).max(1000000).optional(),
  limit:z.int().min(1).max(25).optional()};

// Use only the same projected fields as teams_list and tasks_list. A named
// inbox has no effect on the authenticated person's My work identity.
export function inbox(view,{name,offset=0,limit=10}){
  if(!view?.team||!view.schedule)return;
  const member=view.people.find(m=>m.name===name);
  if(!member)return;
  const tasks=memberTasks(view,name);
  return {member,total:tasks.length,offset,items:tasks.slice(offset,offset+limit)};
}

export function checkAssignment(team,assignee){
  if(!assignee)return;
  const names=assignee.split(",").map(n=>n.trim());
  if(new Set(names).size!==names.length)throw Error("Duplicate assignment.");
  for(const name of names){
    const member=team.find(m=>m.name===name);
    if(member?.type==="agent"&&!team.some(m=>m.type==="human"&&m.name===member.supervisor))
      throw Error("Pending supervisor.");
  }
}

// Assignment details can be supplied by the authenticated dashboard. The MCP
// tool schema stays narrow and existing responsibilities survive partial edits.
const assignmentFields=memberFields.member.extend({responsibilities:z.string().max(600).optional()});
export function patchMember(plan,{previous,member:input}){
  const member=assignmentFields.parse(input);
  const old=plan.team.find(m=>m.name===previous);
  if(previous!==undefined&&(!old||member.name!==previous||member.type&&member.type!==old.type))
    throw Error("Identity change.");
  const profile={...old,...member};
  if(profile.name.trim()!==profile.name||profile.type==="human"&&("skills" in member||"supervisor" in member))
    throw Error("Invalid profile.");
  if(profile.type==="agent"&&!plan.team.some(m=>m.type==="human"&&m.name===profile.supervisor))
    throw Error("Human supervisor required.");
  const team=old?plan.team.map(m=>m===old?profile:m):[...plan.team,profile];
  // Validate against the shared model without local rename propagation,
  // automatic manager binding or rewriting any private and future fields.
  const valid=validatePlan({...plan,team,library:undefined}).team.find(m=>m.name===profile.name);
  for(const key of Object.keys(member)){
    if(Object.hasOwn(valid,key))profile[key]=valid[key];
    else delete profile[key];
  }
  if(!old)profile.role=valid.role;
  if(old&&JSON.stringify(profile)===JSON.stringify(old))throw Error("Empty profile edit.");
  return {document:JSON.stringify({...plan,team}),memberName:profile.name};
}
