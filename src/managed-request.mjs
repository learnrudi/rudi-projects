// Browser requests express intent. Identity, scope, attribution, role, writable
// fields, and the stored task are all supplied independently by the server.
import {randomUUID} from "node:crypto";
import {statuses} from "./display.mjs";

const states=["planned","in_progress","blocked","done"];
export const displayState=state=>statuses[states.indexOf(state)];
export const isId=value=>typeof value==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const revision=n=>Number.isSafeInteger(n)&&n>0;
const object=value=>!!value&&typeof value==="object"&&!Array.isArray(value);
function valid(ok){if(!ok)throw new TypeError("Invalid task operation.")}
function exact(value,keys){
  valid(object(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k)));
}
const date=value=>value===""||(/^20\d\d-\d\d-\d\d$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value);
const fields={
  title:value=>value.trim()&&value.length<=240,
  description:value=>value.length<=6000,
  state:value=>statuses.includes(value),start:date,due:date
};

const tabKeys=["overview","team","gantt","tasks","deliverables","analytics","library"];
function teamRequest(q){
  if(q.action==="team.version"){exact(q,["action"]);return q}
  const keys=["action","memberId","policyRevision"];
  valid(isId(q.memberId)&&revision(q.policyRevision));
  if(q.action==="team.read"){exact(q,keys);return q}
  valid(revision(q.projectRevision));
  keys.push("projectRevision");
  if(q.action==="team.revoke"){exact(q,keys);return q}
  valid(q.action==="team.save");
  exact(q,[...keys,"settings"]);
  exact(q.settings,["tabs","edit","comments","handoff"]);
  const {tabs,edit,comments,handoff}=q.settings;
  exact(tabs,tabKeys);
  for(const tab of tabKeys)valid(["hidden","view"].includes(tabs[tab])||
    (["tasks","gantt"].includes(tab)&&tabs[tab]==="edit"));
  valid(typeof edit==="boolean"&&["none","read","post"].includes(comments));
  valid(["none","keep","day","week"].includes(handoff));
  valid(Object.values(tabs).some(level=>level!=="hidden"));
  return q;
}

export function parseRequest(q){
  valid(object(q));
  if(typeof q.action==="string"&&q.action.startsWith("team."))return teamRequest(q);
  if(q.action==="workspace"){exact(q,["action"]);return q}
  const base=["action","id","via","policyRevision"];
  valid(isId(q.id)&&["tasks","gantt"].includes(q.via)&&revision(q.policyRevision));
  if(q.action==="details"){
    if(Object.hasOwn(q,"previewAs")){valid(isId(q.previewAs));base.push("previewAs")}
    exact(q,base);
    return q;
  }
  if(q.action==="access"){
    exact(q,[...base,"memberId"]);
    valid(isId(q.memberId));
    return q;
  }
  valid(revision(q.taskRevision));
  base.push("taskRevision");
  if(q.action==="task.comment.post"){
    exact(q,[...base,"text"]);
    valid(typeof q.text==="string"&&q.text.trim()&&q.text.length<=2000);
    return q;
  }
  const transfer=q.action==="task.reassign";
  valid(transfer||q.action==="task.update");
  exact(q,[...base,"changes",...(transfer?["assignment"]:[])]);
  valid(object(q.changes)&&(transfer||Object.keys(q.changes).length));
  for(const [key,value] of Object.entries(q.changes))
    valid(Object.hasOwn(fields,key)&&typeof value==="string"&&fields[key](value));
  if(transfer){
    exact(q.assignment,["fromId","toId"]);
    const {fromId,toId}=q.assignment;
    valid((fromId===null||isId(fromId))&&isId(toId)&&fromId!==toId);
  }
  return q;
}

export function mutation(q,stored){
  valid(stored.id===q.id);
  const base={revision:q.taskRevision,mutationId:randomUUID()};
  if(q.action==="task.comment.post")
    return {...base,operation:{kind:"message",id:randomUUID(),taskId:q.id,clientVisible:false,body:q.text.trim()}};
  const task={...stored,...q.changes};
  if(q.changes.state)task.state=states[statuses.indexOf(q.changes.state)];
  for(const key of ["start","due"])if(task[key]==="")task[key]=null;
  if(q.assignment){
    valid(q.assignment.fromId===stored.ownerId);
    task.ownerId=q.assignment.toId;
  }
  return {...base,operation:{kind:"task",task}};
}
