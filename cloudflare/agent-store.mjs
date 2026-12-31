// The owner and the delivery device enter through different authenticated routes.
// Repeat the grant inside every SQL mutation, including retries.
import {proofGuard} from "./remote-mcp/owner-identity.mjs";
import {checksum} from "./storage.mjs";

export const activityDenied={error:"Activity unavailable for this connection."};
const conflict={error:"Conflicting activity. Review the original receipt.",conflict:true};
export const digest=value=>checksum(new TextEncoder().encode(value));
export const validKey=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(v);
const kinds=["progress","blocker","evidence","result","correction","suggestion","gap","coverage"];
const sources=["Codex","Claude Code","ChatGPT","Claude","Connected agent","Reviewer"];
const unsafe=/[\p{C}\p{Zl}\p{Zp}@\/\\{}`<>]|\b(secret|token|password|bearer|credential|transcript|api[ _-]?key|respondent)\b|(?:\d[ .()-]?){8}|[A-Za-z0-9_-]{32,}/iu;
const fields=["eventId","outcomeId","taskId","source","conversation","kind","summary","occurredAt","evidence"];
export function validEvent(e){
  if(!e||Object.keys(e).some(k=>!fields.includes(k)))return false;
  if(![e.eventId,e.outcomeId].every(v=>validKey(v)&&v.length>=8))return false;
  if(!kinds.includes(e.kind)||!sources.includes(e.source))return false;
  if(e.taskId!==undefined&&!validKey(e.taskId)||e.conversation!==undefined&&!validKey(e.conversation))return false;
  if(typeof e.summary!=="string"||!e.summary.trim()||e.summary.length>240||unsafe.test(e.summary))return false;
  if(!Number.isSafeInteger(e.occurredAt)||e.occurredAt<1||e.occurredAt>Date.now()/1000+60)return false;
  return e.evidence===undefined||Array.isArray(e.evidence)&&e.evidence.length<=6&&
    e.evidence.every(v=>typeof v==="string"&&/^(pr|commit|document|test|approval|deploy|receipt):[a-zA-Z0-9._-]{1,80}$/.test(v));
}

export function pilotScope(actor){
  const proof=proofGuard(actor);
  const sql=` FROM agent_pilots l JOIN projects p ON p.slug=l.project JOIN plan_ids i ON i.project=p.slug
    JOIN members m ON m.email=l.owner AND m.project=l.project
    JOIN organization_accounts a ON a.email=l.owner AND a.organization='rudi'
    WHERE l.owner=? AND a.enabled=1 AND l.enabled=1 AND m.enabled=1 AND m.role='owner'
    AND p.active=1 AND p.client='rudi-online'
    AND NOT EXISTS(SELECT 1 FROM workspace_client_plans c WHERE c.project=p.slug AND c.client_id IS NOT NULL)`;
  return {sql:sql+proof.sql,values:[actor.email,...proof.values]};
}

export async function pilots(db,actor){
  const scope=pilotScope(actor);
  const {results}=await db.prepare("SELECT p.slug,i.plan_uuid id,p.document->>'$.name' name"+scope.sql)
    .bind(...scope.values).all();
  return results;
}

// A suggestion can reuse an earlier receipt only while its exact task
// remains a valid target. Match taskless reports separately from named tasks.
function taskReference(event){
  if(!event?.taskId)return {sql:"",values:[]};
  return {sql:` AND EXISTS(SELECT 1 FROM json_each(p.document,'$.tasks') t WHERE t.value->>'$.id'=?
      AND t.value->>'$.retired' IS NULL)
    AND NOT EXISTS(SELECT 1 FROM plan_activity a WHERE a.project=p.slug
      AND a.details->>'$.createdFor'=? AND a.details->>'$.taskId'<>?)`,
    values:[event.taskId,event.outcomeId,event.taskId]};
}

function visible(actor,event){
  const {sql,values}=pilotScope(actor);
  const task=taskReference(event);
  const device=actor.device?" AND e.device=?":"";
  return {sql:"e.owner=?"+device+" AND EXISTS(SELECT 1"+sql+task.sql+" AND (e.project IS NULL OR e.project=p.slug))",
    values:[actor.email,...(actor.device?[actor.device]:[]),...values,...task.values]};
}

export async function eventReceipt(db,actor,eventId,fingerprint,suggestion){
  const access=visible(actor,suggestion);
  const row=await db.prepare(`SELECT e.event_id eventId,e.fingerprint,e.received,e.state,i.plan_uuid id,
    json_extract(e.body,'$.occurredAt') occurredAt,e.resolved
    FROM agent_events e LEFT JOIN plan_ids i ON i.project=e.project WHERE e.event_id=? AND `+access.sql)
    .bind(eventId,...access.values).first();
  if(!row)return null;
  if(fingerprint&&row.fingerprint!==fingerprint)return conflict;
  return row;
}

export async function logActivity(db,actor,{id,event}){
  if(!validEvent(event)||!id&&event.taskId||event.source==="Reviewer"&&actor.role!=="reviewer")return {error:"Invalid or unsafe activity."};
  if(["coverage","gap"].includes(event.kind)&&(!id||actor.role!=="reviewer"))return activityDenied;
  if(actor.role==="reviewer"&&(!["coverage","gap"].includes(event.kind)||event.source!=="Reviewer"))return activityDenied;
  if(actor.role==="sender"&&(!["Codex","Claude Code"].includes(event.source)||event.kind==="suggestion"))return activityDenied;
  const body=JSON.stringify(Object.fromEntries(fields.filter(k=>event[k]!==undefined).map(k=>[k,event[k]])));
  const fingerprint=await digest(JSON.stringify([id??null,body]));
  const state=!id?"unfiled":["suggestion","gap","coverage"].includes(event.kind)?event.kind:"filed";
  const scope=pilotScope(actor);
  const suggestion=state==="suggestion"?event:undefined;
  if(suggestion&&!actor.device){
    const original=await eventReceipt(db,actor,event.eventId,fingerprint,suggestion);
    if(original)return original.error?original:{...original,duplicate:true};
    const access=visible(actor,suggestion);
    const prior=await db.prepare(`SELECT e.event_id eventId FROM agent_events e JOIN plan_ids i ON i.project=e.project
      WHERE i.plan_uuid=? AND e.outcome=? AND e.state IN ('dismissed','accepted',?)
      AND e.body->>'$.kind'=? AND e.body->>'$.summary'=? AND coalesce(e.body->>'$.evidence','[]')=?
      AND (e.body->>'$.taskId') IS ? AND e.event_id<>? AND `+access.sql+" LIMIT 1")
      .bind(id,event.outcomeId,state,event.kind,event.summary,JSON.stringify(event.evidence??[]),
        event.taskId??null,event.eventId,...access.values).first();
    if(prior){
      const receipt=await eventReceipt(db,actor,prior.eventId,undefined,suggestion);
      if(receipt)return {...receipt,duplicate:true};
    }
  }
  const task=taskReference(event);
  const stamp=new Date().toISOString();
  const row=await db.prepare(`INSERT INTO agent_events(owner,event_id,outcome,actor,device,fingerprint,body,project,state,received)
    SELECT l.owner,?,?,?,?,?,?,CASE WHEN ? IS NULL THEN NULL ELSE p.slug END,?,?`+scope.sql+
    " AND (? IS NULL OR i.plan_uuid=?)"+task.sql+
    ` LIMIT 1 ON CONFLICT(owner,event_id) DO NOTHING RETURNING seq`)
    .bind(event.eventId,event.outcomeId,actor.sub,actor.device??null,fingerprint,body,id??null,state,stamp,
      ...scope.values,id??null,id??null,...task.values).first();
  const receipt=await eventReceipt(db,actor,event.eventId,fingerprint,suggestion);
  if(!receipt||receipt.error)return receipt??activityDenied;
  return {...receipt,duplicate:!row};
}

export async function activityList(db,actor,{id,before,limit=20,eventId,outcomeId}){
  const access=visible(actor);
  const {results}=await db.prepare(`SELECT e.seq,e.body,e.received,e.state,i.plan_uuid id,
    (SELECT json_extract(details,'$.taskId') FROM plan_activity
       WHERE project=e.project AND json_extract(details,'$.createdFor')=e.outcome LIMIT 1) linkedTask
    FROM agent_events e JOIN plan_ids i ON e.project=i.project
    WHERE i.plan_uuid=? AND e.state IN ('filed','accepted') AND e.seq<?
    AND (? IS NULL OR e.event_id=?) AND (? IS NULL OR e.outcome=?) AND `+access.sql+
    " ORDER BY e.seq DESC LIMIT ?").bind(id,before??Number.MAX_SAFE_INTEGER,eventId??null,eventId??null,
      outcomeId??null,outcomeId??null,...access.values,limit+1).all();
  if(!results.length&&!(await pilots(db,actor)).some(p=>p.id===id))return activityDenied;
  const items=results.slice(0,limit).map(({body,...meta})=>{
    const event=JSON.parse(body);
    return {...meta,event,attribution:"reported",verification:"unverified",
      ...(event.taskId?{linkedTask:event.taskId}:{})};
  });
  return {items,nextBefore:results.length>limit?items.at(-1).seq:null};
}
