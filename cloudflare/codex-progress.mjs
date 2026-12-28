// Private owner feed. A checkpoint is independent of an edit to the hosted plan.
import {managePlan} from "./manager.mjs";
import {checksum} from "./storage.mjs";

const events=new Set(["request","progress","scope","review","blocker","result","saved","activity"]);
const fields=new Set(["planId","planUuid","type","source","taskId","eventId","kind","summary","reportedAt","status","revision"]);
const denied={status:403},conflict={status:409};
const validKey=value=>typeof value==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value);
function valid(item){
  return item&&Object.keys(item).every(k=>fields.has(k))&&
    Number.isSafeInteger(item.planId)&&item.planId>0&&validKey(item.planUuid)&&
    ["project","campaign","role"].includes(item.type)&&validKey(item.taskId)&&
    typeof item.source==="string"&&/^codex:[a-z0-9-]{1,64}$/.test(item.source)&&
    typeof item.eventId==="string"&&/^[0-9a-f]{64}$/.test(item.eventId)&&events.has(item.kind)&&
    Number.isSafeInteger(item.reportedAt)&&item.reportedAt>0&&item.reportedAt<=Date.now()/1000+60&&
    typeof item.summary==="string"&&item.summary.trim().length>0&&item.summary.length<=240&&
    !/[\p{C}\p{Zl}\p{Zp}@/\\{}`<>]|\b(?:secret|token|password|bearer|credential|transcript|api[ _-]?key|respondent)\b/iu.test(item.summary)&&
    !/(?:\d[ .()-]?){8}|\b[A-Za-z0-9_-]{32,}\b/.test(item.summary)&&
    (item.status===undefined?item.revision===undefined:item.kind==="saved"&&validKey(item.revision)&&
      ["In progress","Blocked","Done"].includes(item.status));
}

const authorized=`FROM projects p JOIN plan_ids i ON i.project=p.slug
  JOIN members m ON m.project=p.slug JOIN plan_sources s ON s.plan_id=i.plan_id
  WHERE p.client='rudi-online' AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'
  AND i.plan_id=? AND i.plan_uuid=? AND s.source=? AND json_extract(p.document,'$.type')=?`;

async function receive(env,actor,item){
  if(!valid(item))return {status:400};
  const db=env.DB;
  const {planId,planUuid,type,source,taskId,eventId,kind,summary,reportedAt,status}=item;
  const keys=[actor.email,planId,planUuid,source,type];
  const eventKey="codex:"+eventId;
  const progress={kind,summary,reportedAt,taskId,source,status};
  const fingerprint=await checksum(new TextEncoder().encode(JSON.stringify(progress)));
  const prior=async()=>db.prepare(`SELECT json_extract(a.details,'$.fingerprint') AS fingerprint
    FROM plan_activity a WHERE a.event_key=? AND a.project IN (SELECT p.slug ${authorized})`)
    .bind(eventKey,...keys).first();
  const previous=await prior();
  if(previous)return previous.fingerprint===fingerprint?{status:200,data:{eventId,duplicate:true}}:conflict;
  // A source can post a checkpoint even before there is a corresponding online task.
  // Only verified, independently permitted status changes use the shared task writer.
  if(status){
    const plan=await db.prepare(`SELECT p.revision ${authorized} AND s.allow_status=1`).bind(...keys).first();
    if(!plan)return denied;
    if(plan.revision!==item.revision)return conflict;
    const result=await managePlan(env,actor,planId,
      {source,taskId,eventId,summary,status,revision:item.revision},{key:eventKey,fingerprint,progress,planUuid});
    if(result.status!==200)return {status:result.status};
    return {status:200,data:{eventId,duplicate:result.data.duplicate}};
  }
  const details=JSON.stringify({kind:"codex",progress,fingerprint});
  const row=await db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT p.slug,?,p.revision,?,? ${authorized}
    ON CONFLICT(project,event_key) DO NOTHING RETURNING id`)
    .bind(eventKey,new Date().toISOString(),details,...keys).first();
  if(row)return {status:200,data:{eventId,duplicate:false}};
  const existing=await prior();
  if(!existing)return denied;
  return existing.fingerprint===fingerprint?{status:200,data:{eventId,duplicate:true}}:conflict;
}

async function recent(db,email){
  // Apply membership and source revocation before limiting the result.
  const {results}=await db.prepare(`SELECT a.id,a.project AS slug,a.saved_at AS received,
      json_extract(a.details,'$.progress') AS progress
    FROM plan_activity a JOIN projects p ON p.slug=a.project JOIN members m ON m.project=p.slug
      JOIN plan_ids i ON i.project=p.slug JOIN plan_sources s ON s.plan_id=i.plan_id
    WHERE p.active=1 AND p.client='rudi-online' AND m.enabled=1 AND m.role='owner' AND m.email=?
      AND a.event_key LIKE 'codex:%' AND s.source=json_extract(a.details,'$.progress.source')
    ORDER BY a.id DESC LIMIT 30`).bind(email).all();
  return {status:200,data:{events:results.map(({id,slug,received,progress})=>{
    const {kind,summary,reportedAt,taskId,status}=JSON.parse(progress);
    return {id,slug,received,kind,summary,reportedAt,taskId,status};
  })}};
}

export function codexProgress(env,actor,input){
  if(!env.WORKSPACE_OWNER||actor.email!==env.WORKSPACE_OWNER||env.CLIENT!=="rudi-online")return denied;
  return input===undefined?recent(env.DB,actor.email):receive(env,actor,input);
}
