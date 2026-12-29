import {z} from "zod";
import {validatePlan,memberTasks} from "../../src/plan.mjs";

export const agentDetails=["connectors","context","permissions"];
const person=z.string().min(1).max(100).regex(/^[^,]+$/);
export const memberFields={
  profileId:z.uuid().optional().describe("Reuse an exact profile on creation, or pair with previous for a RUDI single-project agent rename. Omit for all other edits."),
  distinctProfile:z.boolean().optional().describe("Only true after reviewing existing name, role and capability matches and confirming a distinct identity. Never use to bypass an uncertain match."),
  previous:person.optional().describe("Edit this exact existing name. Omit for creation."),
  member:z.strictObject({
    name:person.describe("Unique name without commas. Keep unchanged except for a reviewed agent rename."),
    type:z.enum(["human","agent"]).optional().describe("Required for creation. Cannot change."),
    role:z.string().max(120).optional(),responsibilities:z.string().max(600).optional(),teamGroup:z.string().max(80).optional(),
    skills:z.string().max(600).optional().describe("Agent skill labels separated by · with spaces."),
    connectors:z.string().max(600).optional().describe("Agent labels only. Never include credentials."),
    context:z.string().max(600).optional().describe("Private assignment context for this supervised agent."),
    permissions:z.string().max(600).optional().describe("Descriptive limits only. Grants no access."),
    supervisor:person.optional().describe("Exact name of the human supervising this agent.")
  })
};
export const inboxFields={id:z.uuid(),name:person,offset:z.int().min(0).max(1000000).optional(),
  limit:z.int().min(1).max(25).optional()};

// Use only the public Team fields here, even on a detailed owner read. A named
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

export function patchMember(plan,{previous,member:input}){
  const member=memberFields.member.parse(input);
  const old=plan.team.find(m=>m.name===previous);
  if(previous!==undefined&&(!old||member.name!==previous||member.type&&member.type!==old.type))
    throw Error("Identity change.");
  const profile={...old,...member};
  if(profile.name.trim()!==profile.name||profile.type==="human"&&["skills","supervisor",...agentDetails].some(k=>k in member))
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
