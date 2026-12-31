import {updateTask} from "../src/plan.mjs";
import {taskReport} from "../src/task-manager.mjs";
import {unmetPrerequisites} from "../src/prerequisites.mjs";
import {appendEvents,editSummary} from "./activity.mjs";
import {checksum} from "./storage.mjs";

const key=value=>typeof value==="string"&&/^[a-zA-Z0-9_.:-]{1,100}$/.test(value);
const fields=new Set(["revision","source","eventId","taskId","summary","status"]);
function valid(input){
  return input&&Object.keys(input).every(k=>fields.has(k))&&key(input.revision)&&
    key(input.source)&&key(input.eventId)&&key(input.taskId)&&
    typeof input.summary==="string"&&input.summary.trim()&&input.summary.length<=500&&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(input.summary)&&
    (input.status===undefined||["In progress","Blocked","Done"].includes(input.status));
}

// Plan IDs are scoped to this DB and the authenticated Access audience.
// Never use a plan's embedded team profiles, links or source labels as grants.
const owner=`FROM plan_ids i JOIN projects p ON p.slug=i.project JOIN members m ON m.project=p.slug
  WHERE i.plan_id=? AND p.client=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'`;
const grant=` AND EXISTS (SELECT 1 FROM plan_sources s
  WHERE s.plan_id=i.plan_id AND s.source=? AND s.allow_status>=?)`;
const conflict={status:409};
const denied={status:403};

function change(plan,input,stamp){
  const task=plan.tasks.find(t=>t.id===input.taskId);
  if(!task||task.retired)return;
  const next={...task};
  if(input.status){
    if(task.kind!=="work"||task.status==="Done"||plan.tasks.some(t=>!t.retired&&t.parentId===task.id))return;
    // This host cannot read other projects, so a prerequisite there always counts as unmet.
    const {waitingFor,prerequisites}=taskReport(plan).tasks.find(t=>t.id===task.id);
    if(input.status!=="Blocked"&&(waitingFor.length||unmetPrerequisites(prerequisites)))return;
    next.status=input.status;
  }
  const text=input.source+" · "+input.summary.trim();
  next.comments=[...(task.comments??[]),{at:stamp,text}];
  // D1 holds immutable file digests. Validate task/parent changes with the
  // normal editor rules and leave the entire library and other fields alone.
  const updated=updateTask({...plan,library:undefined},next);
  return JSON.stringify({...plan,tasks:updated.tasks});
}

async function save(db,actor,project,keys,input,event){
  const revision=crypto.randomUUID(),stamp=new Date().toISOString();
  const document=change(JSON.parse(project.document),input,stamp);
  if(!document)return conflict;
  if(new TextEncoder().encode(document).length>1800000)return {status:413};
  const update=db.prepare(`UPDATE projects SET document=?,revision=?,edited_at=?,edited_by=?
    WHERE slug=(SELECT p.slug ${owner}${grant}) AND revision=? RETURNING revision`)
    .bind(document,revision,stamp,actor.sub,...keys,input.revision);
  const details={...editSummary(project.document,document,"Task Manager"),source:input.source,eventId:input.eventId,
    taskId:input.taskId,fingerprint:event.fingerprint,...(event.progress?{progress:event.progress}:{})};
  const append=appendEvents(project.slug,revision,[{key:event.key,details}]);
  const [saved]=await db.batch([update,db.prepare(append.sql).bind(...append.params)]);
  return saved.results.length?{status:200,data:{revision,duplicate:false}}:conflict;
}

// One explicitly matched, shareable observation per call. A producer supplies
// a stable event ID across retries and across feeds reporting the same work.
export async function managePlan(env,actor,planId,input,checkpoint){
  if(!env.WORKSPACE_OWNER||actor.email!==env.WORKSPACE_OWNER)return denied;
  const db=env.DB,keys=[planId,env.CLIENT,actor.email];
  if(input===undefined){
    const row=await db.prepare(`SELECT p.revision,p.document,i.plan_uuid AS planUuid,
      (SELECT json_group_array(json_object('source',source,'allowStatus',allow_status))
        FROM plan_sources WHERE plan_id=i.plan_id) AS sources ${owner}`).bind(...keys).first();
    if(!row)return denied;
    return {status:200,data:{planId,planUuid:row.planUuid,revision:row.revision,
      sources:JSON.parse(row.sources),...taskReport(JSON.parse(row.document))}};
  }
  if(!valid(input))return {status:400};
  const eventKey=checkpoint?.key??"manager:"+input.eventId;
  keys.push(input.source,Number(input.status!==undefined));
  const project=await db.prepare(`SELECT p.slug,p.document,p.revision,i.plan_uuid AS planUuid,
    (SELECT json_extract(details,'$.fingerprint') FROM plan_activity
     WHERE project=p.slug AND event_key=?) AS prior ${owner}${grant}`).bind(eventKey,...keys).first();
  if(!project)return denied;
  if(checkpoint&&checkpoint.planUuid!==project.planUuid)return denied;
  const payload=JSON.stringify([input.taskId,input.summary.trim(),input.status]);
  const fingerprint=checkpoint?.fingerprint??await checksum(new TextEncoder().encode(payload));
  if(project.prior)return project.prior===fingerprint
    ?{status:200,data:{revision:project.revision,duplicate:true}}:conflict;
  if(input.revision!==project.revision)return conflict;
  return save(db,actor,project,keys,input,checkpoint??{key:eventKey,fingerprint});
}
