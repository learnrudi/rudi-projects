import {effectiveTabs,availableTabs,hasSchedule} from "./permissions.mjs";
import {appendEvents} from "./activity.mjs";
import {bounds,validatePlan} from "../src/plan.mjs";
import {checksum,decompose,hydrate,storeFiles} from "./storage.mjs";

const client="rudi-online";
const encoder=new TextEncoder();
const validEmail=value=>typeof value==="string"&&value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const result=(status,data={})=>({status,data});
const denied=()=>result(403);
const audit=(db,slug,actor,event,subject)=>db.prepare(`INSERT INTO workspace_activity(project,actor,event,subject)
  SELECT ?,?,?,? WHERE changes()=1`).bind(slug,actor.sub,event,subject);

export function canCreate(env,actor){
  return validEmail(actor.email)&&actor.email===env.WORKSPACE_OWNER;
}
function invitedDomain(env,email){
  return validEmail(email)&&email.endsWith("@"+env.WORKSPACE_DOMAIN);
}

async function create(env,actor,input){
  if(!canCreate(env,actor))return denied();
  let plan,slug,document,files;
  try{
    plan=validatePlan(input.plan);
    // A retry of the same snapshot opens its existing plan without overwriting later edits.
    const digest=await checksum(encoder.encode(JSON.stringify([actor.email,plan])));
    slug="w-"+digest;
    ({document,files}=await decompose(plan,slug,plan.type));
  }catch{return result(422)}
  const db=env.DB;
  const lookup=()=>db.prepare(`SELECT p.document,p.revision FROM projects p JOIN members m ON p.slug=m.project
    WHERE p.client=? AND p.slug=? AND p.active=1 AND m.email=? AND m.role='owner' AND m.enabled=1`)
    .bind(client,slug,actor.email).first();
  let saved=await lookup();
  if(!saved){
    await storeFiles(env.FILES,files);
    const rev=crypto.randomUUID();
    const stamp=new Date().toISOString();
    const created=appendEvents(slug,rev,[{key:"create:"+rev,details:{kind:"create"}}]);
    await db.batch([
      db.prepare(`INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at)
        VALUES (?,?,?,?,1,?,?) ON CONFLICT(slug) DO NOTHING`).bind(slug,client,rev,document,actor.sub,stamp),
      db.prepare(`INSERT INTO members(project,email,role,enabled)
        SELECT slug,?,'owner',1 FROM projects WHERE slug=? AND client=? AND revision=?`)
        .bind(actor.email,slug,client,rev),
      audit(db,slug,actor,"create",null),
      db.prepare(created.sql).bind(...created.params)
    ]);
    saved=await lookup();
  }
  if(!saved)return result(503);
  const copy=await hydrate(env.FILES,slug,saved.document);
  const same=JSON.stringify(copy)===JSON.stringify(plan);
  return result(same?200:409,{slug});
}

async function accept(env,actor,code){
  if(typeof code!=="string"||!invitedDomain(env,actor.email))return denied();
  const db=env.DB;
  const now=Date.now();
  const row=await db.prepare(`SELECT i.project FROM workspace_invites i JOIN projects p ON p.slug=i.project
    WHERE p.client=? AND p.active=1 AND i.email=? AND i.code=? AND i.state='pending' AND i.expires>?`)
    .bind(client,actor.email,code,now).first();
  if(!row)return denied();
  const [grant]=await db.batch([
    db.prepare(`INSERT INTO members(project,email,role,enabled)
      SELECT i.project,i.email,i.role,1 FROM workspace_invites i JOIN projects p ON i.project=p.slug
      WHERE p.client=? AND p.active=1 AND i.code=? AND i.email=? AND i.state='pending' AND i.expires>?
      ON CONFLICT(project,email) DO UPDATE SET role=excluded.role,enabled=1 WHERE members.role!='owner' AND members.enabled=0`)
      .bind(client,code,actor.email,Date.now()),
    db.prepare("UPDATE workspace_invites SET state='accepted' WHERE code=? AND changes()=1").bind(code),
    audit(db,row.project,actor,"accept",actor.email)
  ]);
  return grant.meta.changes===1?result(200,{slug:row.project}):denied();
}

async function manage(env,actor,input){
  const db=env.DB;
  const {action,slug,role}=input;
  if(!canCreate(env,actor)||typeof slug!=="string")return denied();
  const owner=`SELECT p.slug FROM projects p JOIN members m ON m.project=p.slug
    WHERE p.client=? AND p.slug=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'`;
  const keys=[client,slug,actor.email];
  if(!await db.prepare(owner).bind(...keys).first())return denied();
  if(action==="members"){
    const {results}=await db.prepare(`SELECT email,role,state,expires,code FROM workspace_invites
      WHERE project=? AND state!='revoked' ORDER BY email`).bind(slug).all();
    const {name}=await db.prepare("SELECT json_extract(document,'$.name') AS name FROM projects WHERE slug=?").bind(slug).first();
    return result(200,{members:results,name,domain:env.WORKSPACE_DOMAIN});
  }
  const email=typeof input.email==="string"?input.email.trim().toLowerCase():"";
  if(!invitedDomain(env,email)||email===actor.email)return result(400);
  if(action==="invite"&&["viewer","contributor"].includes(role)){
    const code=crypto.randomUUID();
    const [sent]=await db.batch([
      db.prepare(`INSERT INTO workspace_invites(project,email,code,role,state,expires)
        SELECT ?,?,?,?,'pending',? WHERE EXISTS (${owner}) AND NOT EXISTS
        (SELECT 1 FROM members WHERE project=? AND email=? AND enabled=1)
        ON CONFLICT(project,email) DO UPDATE SET code=excluded.code, role=excluded.role, state='pending', expires=excluded.expires`)
        .bind(slug,email,code,role,Date.now()+7*86400000,...keys,slug,email),
      audit(db,slug,actor,"invite-"+role,email)
    ]);
    return sent.meta.changes===1?result(200,{code}):result(409);
  }
  if(action!=="revoke"||typeof input.code!=="string")return result(400);
  const [revoked]=await db.batch([
    db.prepare(`UPDATE workspace_invites SET state='revoked' WHERE project=? AND email=? AND code=?
      AND state!='revoked' AND EXISTS (${owner})`).bind(slug,email,input.code,...keys),
    audit(db,slug,actor,"revoke",email),
    db.prepare("DELETE FROM project_signin_links WHERE project=? AND email=? AND changes()=1").bind(slug,email),
    db.prepare(`UPDATE members SET enabled=0 WHERE project=? AND email=? AND role!='owner'
      AND EXISTS (SELECT 1 FROM workspace_invites WHERE code=? AND project=? AND email=? AND state='revoked')
      AND EXISTS (${owner})`).bind(slug,email,input.code,slug,email,...keys)
  ]);
  return revoked.meta.changes===1?result(200):result(409);
}

// The dashboard reads summaries, never the library, notes, email grants or invitation codes.
// Original projects still open under their own Access audience and require the pilot owner.
async function listPlans(env,actor,creator){
  const includeOriginals=creator&&env.CLIENT==="rudi";
  const ids=env.TASK_MANAGER==="1"&&creator;
  const {results}=await env.DB.prepare(`SELECT p.slug,p.client,p.edited_at,m.role,a.tabs AS selection,l.layout AS originalLayout,
    CASE WHEN json_type(p.document,'$.tabs')='array' THEN
      (SELECT json_group_array(json_object('id',value->>'$.id','name',value->>'$.name','visible',value->>'$.visible'))
       FROM json_each(p.document,'$.tabs')) END AS layout,
    ${ids?"i.plan_id AS planId,i.plan_uuid AS planUuid,":""}
    json_extract(p.document,'$.name') AS name,coalesce(json_extract(p.document,'$.type'),'project') AS type,
    json_extract(p.document,'$.month') AS month,json_extract(p.document,'$.endDate') AS endDate,
    (SELECT json_group_array(json_object('name',t.value->>'$.name','type',t.value->>'$.type','role',t.value->>'$.role'))
      FROM json_each(p.document,'$.team') t) AS team,
    (SELECT json_object('total',count(*),'done',count(*) FILTER(WHERE j.value->>'$.status'='Done'),
      'blocked',count(*) FILTER(WHERE j.value->>'$.status'='Blocked')) FROM json_each(p.document,'$.tasks') j) AS progress,
    (SELECT json_object('name',j.value->>'$.name','due',j.value->>'$.end','id',j.value->>'$.id')
      FROM json_each(p.document,'$.tasks') j WHERE j.value->>'$.status'!='Done'
      ORDER BY j.value->>'$.end',j.key LIMIT 1) AS nextTask
    FROM projects p JOIN members m ON m.project=p.slug
    LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
    LEFT JOIN original_tab_layouts l ON l.project=p.slug
    ${ids?"JOIN plan_ids i ON i.project=p.slug":""}
    WHERE p.active=1 AND m.email=? AND m.enabled=1 AND
      (p.client=? OR (?=1 AND p.client='rudi' AND m.role='owner'))
    ORDER BY p.edited_at DESC,p.slug`).bind(actor.email,client,Number(includeOriginals)).all();
  return results.flatMap(row=>{
    const original=row.client==="rudi";
    const valid=original?/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/:/^w-[a-f0-9]{64}$/;
    if(!valid.test(row.slug))return [];
    const {slug,name,role,type,month,endDate,edited_at}=row;
    const finish=type==="role"?null:bounds({month,endDate:endDate??undefined})[1];
    const identity=ids&&role==="owner"?{planId:row.planId,planUuid:row.planUuid}:{};
    const allowed=availableTabs({type,tabs:JSON.parse(row.layout)});
    const tabs=role==="owner"?allowed:effectiveTabs(allowed,row.selection,row.originalLayout);
    if(!tabs.length)return [];
    const team=tabs.includes("team")?JSON.parse(row.team):[];
    const work=hasSchedule(tabs)?{...JSON.parse(row.progress),nextTask:row.nextTask?JSON.parse(row.nextTask):null}:
      {total:0,done:0,blocked:0,nextTask:null};
    return [{...identity,slug,name,role,type,finish,edited_at,original,team,...work}];
  });
}

export async function workspaceAction(env,actor,input){
  if(!canCreate(env,actor)&&!invitedDomain(env,actor.email))return denied();
  if(input?.action==="identity"||input?.action==="list"){
    const creator=canCreate(env,actor);
    const identity={email:actor.email,creator};
    if(input.action==="identity")return result(200,identity);
    return result(200,{...identity,plans:await listPlans(env,actor,creator)});
  }
  if(input?.action==="save")return create(env,actor,input);
  if(input?.action==="accept")return accept(env,actor,input.code);
  if(!input?.action)return result(400);
  return manage(env,actor,input);
}
