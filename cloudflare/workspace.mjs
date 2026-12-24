import {accept,audit,canCreate,denied,manage,result,workspaceUser} from "./invitations.mjs";
import {memberships,choices,selectedWorkspace} from "./workspace-memberships.mjs";
import {effectiveTabs,availableTabs,hasSchedule} from "./permissions.mjs";
import {appendEvents} from "./activity.mjs";
import {clientsQuery,directoryOwner,organize,clientExists,destinationArgs,clientConflict,validId} from "./workspace-clients.mjs";
import {bounds,createPlan,validatePlan} from "../src/plan.mjs";
import {checksum,decompose,hydrate,storeFiles} from "./storage.mjs";

const client="rudi-online";
const encoder=new TextEncoder();

async function create(env,actor,input){
  if(!canCreate(env,actor))return denied();
  const fresh=input.action==="clientProject";
  const filed=fresh||input.clientId!==undefined;
  if(filed&&!directoryOwner(env,actor))return denied();
  const target=filed?destinationArgs(actor,input):null;
  if(filed&&!target||fresh&&!validId(input.requestId))return result(400,{reason:"clientInput"});
  let plan,slug,document,files;
  try{
    plan=fresh?createPlan(input.name,input.month):validatePlan(input.plan);
    // A retry of the same snapshot opens its existing plan without overwriting later edits.
    const scope=target?[input.clientId,fresh?input.requestId:"import"]:[];
    const digest=await checksum(encoder.encode(JSON.stringify([actor.email,plan,...scope])));
    slug="w-"+digest;
    ({document,files}=await decompose(plan,slug,plan.type));
  }catch{return fresh?result(400,{reason:"clientInput"}):result(422)}
  const db=env.DB;
  if(target&&!await db.prepare("SELECT 1 WHERE "+clientExists).bind(...target).first())return clientConflict();
  const lookup=()=>db.prepare(`SELECT p.document,p.revision
    ${target?",(SELECT client_id FROM workspace_client_plans WHERE owner=m.email AND project=p.slug) AS clientId":""}
    FROM projects p JOIN members m ON p.slug=m.project
    WHERE p.client=? AND p.slug=? AND p.active=1 AND m.email=? AND m.role='owner' AND m.enabled=1`)
    .bind(client,slug,actor.email).first();
  let saved=await lookup();
  if(!saved){
    await storeFiles(env.FILES,files);
    const rev=crypto.randomUUID();
    const stamp=new Date().toISOString();
    const created=appendEvents(slug,rev,[{key:"create:"+rev,details:{kind:"create"}}]);
    const statements=[
      db.prepare(`INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at)
        SELECT ?,?,?,?,1,?,? WHERE ${target?clientExists:"1"} ON CONFLICT(slug) DO NOTHING`)
        .bind(slug,client,rev,document,actor.sub,stamp,...(target??[])),
      db.prepare(`INSERT INTO members(project,email,role,enabled)
        SELECT slug,?,'owner',1 FROM projects WHERE slug=? AND client=? AND revision=?`)
        .bind(actor.email,slug,client,rev),
      audit(db,slug,actor,"create",null),
      db.prepare(created.sql).bind(...created.params)
    ];
    if(target)statements.push(db.prepare(`INSERT INTO workspace_client_plans(owner,project,client_id)
      SELECT ?,slug,? FROM projects WHERE slug=? AND client=? AND revision=?`)
      .bind(actor.email,input.clientId,slug,client,rev));
    await db.batch(statements);
    saved=await lookup();
  }
  if(target&&saved?.clientId!==input.clientId)return clientConflict();
  if(!saved)return result(503);
  const copy=await hydrate(env.FILES,slug,saved.document);
  const same=JSON.stringify(copy)===JSON.stringify(plan);
  return result(same?200:409,{slug});
}

// The dashboard reads summaries, never the library, notes, email grants or invitation codes.
// Original projects still open under their own Access audience and require the pilot owner.
async function listPlans(env,actor,creator){
  const includeOriginals=creator&&env.CLIENT==="rudi";
  const ids=env.TASK_MANAGER==="1"&&creator;
  const directory=directoryOwner(env,actor);
  const query=env.DB.prepare(`SELECT p.slug,p.client,p.edited_at,m.role,a.tabs AS selection,l.layout AS originalLayout,
    CASE WHEN json_type(p.document,'$.tabs')='array' THEN
      (SELECT json_group_array(json_object('id',value->>'$.id','name',value->>'$.name','visible',value->>'$.visible'))
       FROM json_each(p.document,'$.tabs')) END AS layout,p.document->'$.capabilities' AS capabilities,
    ${directory?"f.client_id AS clientId,f.revision AS filingRevision,":""}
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
    ${directory?"LEFT JOIN workspace_client_plans f ON f.project=p.slug AND f.owner=m.email":""}
    LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
    LEFT JOIN original_tab_layouts l ON l.project=p.slug
    ${ids?"JOIN plan_ids i ON i.project=p.slug":""}
    WHERE p.active=1 AND m.email=? AND m.enabled=1 AND
      (p.client=? OR (?=1 AND p.client='rudi' AND m.role='owner'))
    ORDER BY p.edited_at DESC,p.slug`).bind(actor.email,client,Number(includeOriginals));
  const [rows,groups]=directory?await env.DB.batch([query,clientsQuery(env.DB,actor)]):[await query.all()];
  const plans=rows.results.flatMap(row=>{
    const original=row.client==="rudi";
    const valid=original?/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/:/^w-[a-f0-9]{64}$/;
    if(!valid.test(row.slug))return [];
    const {slug,name,role,type,month,endDate,edited_at}=row;
    const finish=type==="role"?null:bounds({month,endDate:endDate??undefined})[1];
    const identity=ids&&role==="owner"?{planId:row.planId,planUuid:row.planUuid}:{};
    const allowed=availableTabs({type,tabs:JSON.parse(row.layout),capabilities:JSON.parse(row.capabilities)});
    const tabs=role==="owner"?allowed:effectiveTabs(allowed,row.selection,row.originalLayout,type);
    if(!tabs.length)return [];
    const team=tabs.includes("team")?JSON.parse(row.team):[];
    const work=hasSchedule(tabs)?{...JSON.parse(row.progress),nextTask:row.nextTask?JSON.parse(row.nextTask):null}:
      {total:0,done:0,blocked:0,nextTask:null};
    const filing=directory&&role==="owner"&&row.filingRevision?
      {clientId:row.clientId,filingRevision:row.filingRevision}:{};
    return [{...identity,slug,name,role,type,finish,edited_at,original,team,...work,...filing}];
  });
  return groups?{plans,clients:groups.results}:{plans};
}

export async function workspaceAction(env,actor,input){
  if(!workspaceUser(env,actor))return denied();
  if(input?.action==="workspace"){
    if(!validId(input.id))return denied();
    const view=selectedWorkspace(await memberships(env,actor),input.id);
    return view?result(200,{email:actor.email,...view}):denied();
  }
  if(input?.action==="identity"||input?.action==="list"){
    const creator=canCreate(env,actor);
    const identity={email:actor.email,creator};
    if(input.action==="identity"){
      if(input.withClients===true&&directoryOwner(env,actor))
        identity.clients=(await clientsQuery(env.DB,actor).all()).results;
      return result(200,identity);
    }
    const [plans,spaces]=await Promise.all([listPlans(env,actor,creator),memberships(env,actor)]);
    return result(200,{...identity,...plans,...(spaces.length?{workspaces:choices(spaces)}:{})});
  }
  if(input?.action==="save"||input?.action==="clientProject")return create(env,actor,input);
  if(["createClient","renameClient","removeClient","filePlan"].includes(input?.action))return organize(env,actor,input);
  if(input?.action==="accept")return accept(env,actor,input.code);
  if(!input?.action)return result(400);
  return manage(env,actor,input);
}
