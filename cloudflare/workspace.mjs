import {reviewIntake,intakeBindings} from "./directory-intake.mjs";
import {directoryAction,directoryFields,teamChoices} from "./workspace-directory.mjs";
import {personalProfile,groupSignins} from "./workspace-profile.mjs";
import {retirementAction} from "./initiative-retirement.mjs";
import {portfolioScope,validPortfolioSlug,lifecycleColumn,initiativeStatus,setInitiativeStatus} from "./initiative-status.mjs";
import {dashboardColumns,overviewFields,linkOwner} from "./workspace-summary.mjs";
import {unitAction,unitQueries} from "./workspace-units.mjs";
import {accept,audit,canCreate,denied,manage,result,workspaceUser} from "./invitations.mjs";
import {guestGrant,organizationSignins} from "./workspace-accounts.mjs";
import {memberships} from "./workspace-memberships.mjs";
import {presentation} from "./initiative-policy.mjs";
import {effectiveTabs,webTabs,hasWorkView} from "./permissions.mjs";
import {appendEvents} from "./activity.mjs";
import {clientsQuery,directoryOwner,organize,clientExists,destinationArgs,clientConflict,validId} from "./workspace-clients.mjs";
import {bounds,createPlan,validatePlan} from "../src/plan.mjs";
import {checksum,decompose,hydrate,storeFiles} from "./storage.mjs";

const client="rudi-online";
const encoder=new TextEncoder();

// source is an internal, revision-bound version copy guard, never request data.
export async function create(env,actor,input,source){
  if(!canCreate(env,actor))return denied();
  const fresh=input.action==="clientProject";
  const filed=fresh||input.clientId!==undefined;
  if(filed&&!directoryOwner(env,actor))return denied();
  const target=filed?destinationArgs(actor,input):null;
  if(filed&&!target||fresh&&!validId(input.requestId))return result(400,{reason:"clientInput"});
  let plan,slug,document,files;
  try{
    // Compare the same normalized member fields returned by hydrate on first save and retry.
    plan=validatePlan(fresh?createPlan(input.name,input.month):input.plan);
    // A retry of the same snapshot opens its existing plan without overwriting later edits.
    const scope=source?["version-copy",source.key]:target?[input.clientId,fresh?input.requestId:"import"]:[];
    // Keep the pre-manager idempotency key for retried client requests.
    const identity=fresh?{...plan,team:[]}:source?source.copyIdentity(plan):plan;
    const digest=await checksum(encoder.encode(JSON.stringify([actor.email,identity,...scope])));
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
    if(input.teamChoices!==undefined&&!Array.isArray(input.teamChoices))return result(400);
    const intake=directoryOwner(env,actor)?await reviewIntake(db,actor.email,plan.team,input.teamChoices):null;
    if(intake?.error)return result(409,{reason:"directoryChanged"});
    if(intake?.pending.length)return result(409,{reason:"reviewTeam",pending:intake.pending});
    await storeFiles(env.FILES,files);
    const rev=crypto.randomUUID();
    const stamp=new Date().toISOString();
    const created=appendEvents(slug,rev,[{key:"create:"+rev,details:{kind:"create"}}]);
    const statements=[
      db.prepare(`INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at)
        SELECT ?,?,?,?,1,?,? WHERE ${source?.sql??(target?clientExists:"1")} ON CONFLICT(slug) DO NOTHING`)
        .bind(slug,client,rev,document,actor.sub,stamp,...(source?.values??target??[])),
      db.prepare(`INSERT INTO members(project,email,role,enabled)
        SELECT slug,?,'owner',1 FROM projects WHERE slug=? AND client=? AND revision=?`)
        .bind(actor.email,slug,client,rev),
      audit(db,slug,actor,"create",null),
      db.prepare(created.sql).bind(...created.params)
    ];
    if(target)statements.push(db.prepare(`INSERT INTO workspace_client_plans(owner,project,client_id)
      SELECT ?,slug,? FROM projects WHERE slug=? AND client=? AND revision=?`)
      .bind(actor.email,input.clientId,slug,client,rev));
    if(intake)statements.push(...intakeBindings(db,actor.email,slug,rev,intake.bindings));
    await db.batch([...(intake?.guards??[]),...statements]);
    saved=await lookup();
  }
  if(target&&saved?.clientId!==input.clientId)return clientConflict();
  if(!saved)return result(source?409:503);
  const copy=await hydrate(env.FILES,slug,saved.document);
  const same=source?JSON.stringify(source.copyIdentity(copy))===JSON.stringify(source.copyIdentity(plan)):
    JSON.stringify(copy)===JSON.stringify(plan);
  return result(same?200:409,{slug});
}

// The dashboard reads summaries, never the library, notes, email grants or invitation codes.
// Original projects still open under their own Access audience and require the pilot owner.
async function listPlans(env,actor,creator,dashboard,{guest=false,library=false}={}){
  const includeOriginals=creator&&env.CLIENT==="rudi";
  const ids=!library&&env.TASK_MANAGER==="1"&&creator;
  const directory=!library&&directoryOwner(env,actor);
  const units=dashboard&&directory;
  // Preserve the existing dashboard while an additive rollout is pending.
  const profiles=units&&ids&&!!await env.DB.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type='view' AND name='workforce_import'").first();
  const details=library?"":`,
    json_extract(p.document,'$.month') AS month,json_extract(p.document,'$.endDate') AS endDate,
    (SELECT json_group_array(json_patch(
      json_object('name',t.value->>'$.name','type',t.value->>'$.type','role',t.value->>'$.role'${profiles?directoryFields:""}),
      json_object('teamGroup',t.value->>'$.teamGroup'${dashboard?",'supervisor',t.value->>'$.supervisor'":""})))
      FROM json_each(p.document,'$.team') t) AS team,
    (SELECT json_object('total',count(*),'done',count(*) FILTER(WHERE j.value->>'$.status'='Done'),
      'blocked',count(*) FILTER(WHERE j.value->>'$.status'='Blocked')) FROM json_each(p.document,'$.tasks') j WHERE j.value->>'$.retired' IS NULL) AS progress,
    (SELECT json_object('name',j.value->>'$.name','due',j.value->>'$.end','id',j.value->>'$.id')
      FROM json_each(p.document,'$.tasks') j WHERE j.value->>'$.retired' IS NULL AND j.value->>'$.status'!='Done'
      ORDER BY CASE j.value->>'$.priority' WHEN 'Urgent' THEN 0 WHEN 'High' THEN 1 WHEN 'Low' THEN 3 ELSE 2 END,
        j.value->>'$.end',j.key LIMIT 1) AS nextTask`;
  const titles=library?`(SELECT json_group_array(t.value->>'$.title') FROM json_each(p.document,'$.library.items') t) AS titles,`:"";
  const query=env.DB.prepare(`SELECT p.slug,p.client,p.edited_at,m.role,a.tabs AS selection,l.layout AS originalLayout,
    ${titles}
    CASE WHEN json_type(p.document,'$.tabs')='array' THEN
      (SELECT json_group_array(json_object('id',value->>'$.id','name',value->>'$.name','visible',value->>'$.visible'))
       FROM json_each(p.document,'$.tabs')) END AS layout,p.document->'$.capabilities' AS capabilities,
    ${dashboard?dashboardColumns+lifecycleColumn+",":""}
    ${units?"u.unit_id AS unitId,u.revision AS assignment,":""}
    ${directory?"f.client_id AS clientId,f.revision AS filingRevision,":""}
    ${ids?"i.plan_id AS planId,i.plan_uuid AS planUuid,":""}
    json_extract(p.document,'$.name') AS name,coalesce(json_extract(p.document,'$.type'),'project') AS type${details}
    FROM projects p JOIN members m ON m.project=p.slug
    ${dashboard?"LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email":""}
    ${units?"LEFT JOIN workspace_unit_plans u ON u.project=p.slug AND u.owner=m.email":""}
    ${directory?"LEFT JOIN workspace_client_plans f ON f.project=p.slug AND f.owner=m.email":""}
    LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
    LEFT JOIN original_tab_layouts l ON l.project=p.slug
    ${ids?"JOIN plan_ids i ON i.project=p.slug":""}
    WHERE ${portfolioScope} ${guest?"AND "+guestGrant:""}
      AND EXISTS(SELECT 1 FROM organization_accounts o WHERE o.organization='rudi' AND o.email=m.email AND o.enabled=1)
    ORDER BY p.edited_at DESC,p.slug`).bind(actor.email,Number(includeOriginals));
  const [rows,groups,configuration,catalog,choices]=directory?
    await env.DB.batch([query,clientsQuery(env.DB,actor),...(units?unitQueries(env.DB,actor.email):[]),
      ...(profiles?[teamChoices(env.DB,actor.email)]:[])]):[await query.all()];
  const settings=configuration?.results[0];
  const keys=new Map();
  const documents=[];
  const plans=rows.results.flatMap(row=>{
    const original=row.client==="rudi";
    if(!validPortfolioSlug(row))return [];
    const {slug,name,role,type,month,endDate,edited_at}=row;
    const identity=ids&&role==="owner"?{planId:row.planId,planUuid:row.planUuid}:{};
    const allowed=webTabs({type,tabs:JSON.parse(row.layout),capabilities:JSON.parse(row.capabilities)});
    const tabs=role==="owner"?allowed:effectiveTabs(allowed,row.selection,row.originalLayout,type);
    if(!tabs.length)return [];
    if(library){
      if(tabs.includes("library"))documents.push({slug,titles:JSON.parse(row.titles)});
      return [{slug}];
    }
    const finish=type==="role"?null:bounds({month,endDate:endDate??undefined})[1];
    const team=tabs.includes("team")?JSON.parse(row.team):[];
    const work=hasWorkView(tabs)?{...JSON.parse(row.progress),nextTask:row.nextTask?JSON.parse(row.nextTask):null}:
      {total:0,done:0,blocked:0,nextTask:null};
    const filing=directory&&role==="owner"&&row.filingRevision?
      {clientId:row.clientId,filingRevision:row.filingRevision}:{};
    if(dashboard&&team.length)groupSignins(team,row,keys);
    const summary=dashboard?overviewFields(row,team,tabs,hasWorkView(tabs)):{};
    if(summary.scheduleTab==="tasks"&&!tabs.includes("tasks"))summary.scheduleTab=tabs.includes("board")?"board":"calendar";
    if(dashboard&&!tabs.includes("gantt"))for(const task of summary.tasks)delete task.start;
    if(dashboard&&tabs.includes("library"))summary.libraryVisible=true;
    if(dashboard)summary.status=initiativeStatus(summary.scheduleVisible?work:null,row.lifecycle,type);
    if(units&&role==="owner"&&settings?.enabled){
      summary.unitId=row.unitId;
      summary.assignment=row.assignment??0;
    }
    const grant=role==="owner"?{role}:presentation(tabs,row.selection,role);
    return [{...summary,...identity,slug,name,role:grant.role,first:grant.first,type,finish,edited_at,original,team,...work,...filing}];
  });
  if(library)return {plans,catalog:documents};
  const result={plans};
  if(env.sample)result.sample=true;
  if(directory&&dashboard&&!env.sample)result.organization=true;
  if(profiles){
    result.directory=true;
    result.teamChoices=choices.results;
  }
  if(groups)result.clients=groups.results;
  if(dashboard)result.portfolio=directory&&plans.filter(p=>p.role==="owner").length>1;
  if(units)result.units={enabled:!!settings?.enabled,version:settings?.version??null,items:settings?.enabled?catalog.results:[]};
  return result;
}

// Only the distinct guest audience can use this projection. Restrict it to
// explicitly accepted grants and never include the private workspace switcher.
export async function guestSummary(env,actor,library=false){
  const {plans,catalog}=await listPlans(env,actor,false,!library,{guest:true,library});
  return {plans,catalog,creator:false};
}

export async function workspaceAction(env,actor,input){
  if(!workspaceUser(env,actor))return denied();
  if(["directoryAssign","directoryEdit","directoryTitle","directoryChoice"].includes(input?.action))
    return directoryOwner(env,actor)&&env.TASK_MANAGER==="1"?directoryAction(env,actor,input):denied();
  if(["reviewRetirement","retireInitiative"].includes(input?.action))return retirementAction(env,actor,input);
  if(input?.action==="setInitiativeStatus")return setInitiativeStatus(env,actor,input);
  if(input?.action==="profile"||input?.action==="saveProfile")return personalProfile(env,actor,input);
  if(input?.action==="workspace")return denied();
  if(["organizationSignins","addSignin"].includes(input?.action))
    return directoryOwner(env,actor)&&!env.sample?organizationSignins(env,input):denied();
  if(input?.action==="portfolioLibrary"){
    const data=await listPlans(env,actor,canCreate(env,actor),false,{library:true});
    return result(200,data.catalog);
  }
  if(input?.action==="identity"||input?.action==="list"){
    const creator=canCreate(env,actor);
    const identity={email:actor.email,creator};
    if(input.action==="identity"){
      if(input.withClients===true&&directoryOwner(env,actor))
        identity.clients=(await clientsQuery(env.DB,actor).all()).results;
      return result(200,identity);
    }
    const [plans,spaces]=await Promise.all([listPlans(env,actor,creator,input.dashboard===true),memberships(env,actor)]);
    return result(200,{...identity,...plans,...(spaces.length?{workspaces:spaces}:{})});
  }
  if(input?.action==="linkSelf"||input?.action==="unlinkSelf")return linkOwner(env,actor,input);
  if(["configureUnits","createUnit","renameUnit","assignUnit"].includes(input?.action))return unitAction(env,actor,input);
  if(input?.action==="save"||input?.action==="clientProject")return create(env,actor,input);
  if(["createClient","renameClient","removeClient","filePlan"].includes(input?.action))return organize(env,actor,input);
  if(input?.action==="accept")return accept(env,actor,input.code);
  if(!input?.action)return result(400);
  return manage(env,actor,input);
}
