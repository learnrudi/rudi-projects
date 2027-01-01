import {workspaceHosts} from "./workspace-domain.mjs";
import {operatorRequest} from "./operator-request.mjs";
import {enableSchedule,prepareLog,verifySchedule} from "./activity-operator.mjs";
import {readFileSync} from "node:fs";
import {isDeepStrictEqual as same} from "node:util";
import {pilot,checkpoint} from "./account.mjs";
import {exclusive,journal} from "./journal.mjs";
import {livePilotVersion,checkWorker,updatePilotEditor,release} from "./deploy.mjs";
import {inspect,query,ensureStorage,initialize} from "./provision.mjs";
import {verifyPilot} from "./verify.mjs";

import {workspaceLabel as name,knownWorkspace} from "./access-names.mjs";
const domain=pilot.host+"/workspace";

export async function workspaceAccess({api,email},{state,save},write){
  const include=[{email_domain:{domain:pilot.zone}}];
  if(!email.endsWith("@"+pilot.zone))include.push({email:{email}});
  if(!state.workspacePolicy){
    if(!write)throw Error("Missing workspace policy");
    const policies=await api("/access/policies?per_page=100");
    if(policies.some(item=>knownWorkspace(item.name)))throw Error("Workspace policy already exists");
    const created=await api("/access/policies",{method:"POST",body:{name,decision:"allow",include,require:[],exclude:[]}});
    if(!created.id)throw Error("Workspace policy not confirmed");
    save({workspacePolicy:created.id});
  }
  const policy=await api("/access/policies/"+state.workspacePolicy);
  if(!knownWorkspace(policy.name)||policy.decision!=="allow"||!same(policy.include,include)||policy.require?.length||policy.exclude?.length)
    throw Error("Unexpected workspace policy");
  if(!state.workspaceApp){
    if(!write)throw Error("Missing workspace application");
    const app=await api("/access/apps",{method:"POST",body:{type:"self_hosted",domain,name,session_duration:"8h",
      app_launcher_visible:false,policies:[{id:state.workspacePolicy,precedence:1}]}});
    if(!app.id)throw Error("Workspace application not confirmed");
    save({workspaceApp:app.id});
  }
  const app=await api("/access/apps/"+state.workspaceApp);
  if(!app.aud||!knownWorkspace(app.name)||app.domain!==domain||app.type!=="self_hosted"||app.app_launcher_visible!==false||
    app.policies?.length!==1||app.policies[0].id!==state.workspacePolicy||app.session_duration!=="8h")
    throw Error("Unexpected workspace application");
  const {workspaceHost,privateWorkspace}=workspaceHosts(app);
  return {WORKSPACE_AUD:app.aud,WORKSPACE_OWNER:email,WORKSPACE_DOMAIN:pilot.zone,
    ...(workspaceHost?{workspaceHost}:{}),...(privateWorkspace?{privateWorkspace}:{})};
}

export async function probe(issuer,request=fetch){
  for(const path of ["","/save","/api","/plans/w-"+("0".repeat(64))]){
    const response=await operatorRequest("https://"+domain+path,{redirect:"manual"},request);
    const location=response.headers.get("location");
    if(![302,303,307].includes(response.status)||!location||new URL(location).origin!==issuer||
        new URL(location).pathname!=="/cdn-cgi/access/login/"+pilot.host)
      throw Error("Workspace sign-in redirect not verified");
  }
}

// Enable saved reports only after existing and future plans have stable IDs.
// Neither this migration nor a later workspace release grants source access.
export async function prepareManager(run){
  const schema=readFileSync(new URL("./manager.sql",import.meta.url),"utf8");
  for(const statement of schema.trim().split(/;\n\n/))await run(statement);
  const [row]=await run(`SELECT
    (SELECT count(*) FROM projects p LEFT JOIN plan_ids i ON p.slug=i.project
      WHERE i.plan_id IS NULL OR i.plan_id<=0 OR length(i.plan_uuid)<>36) AS missing,
    (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name='assign_plan_id' AND tbl_name='projects') AS ready`);
  if(row?.missing!==0||row.ready!==1)throw Error("Task Manager plan identities were not verified");
  return {TASK_MANAGER:"1"};
}

// Repeatable workspace DDL only. Provisioning a feed is a separate first-time action.
export async function migrateWorkspace(run){
  for(const file of ["workspace","activity","profile"]){
    const sql=readFileSync(new URL("./"+file+".sql",import.meta.url),"utf8");
    for(const stmt of sql.trim().split(/;\n\n/))await run(stmt);
  }
  return prepareManager(run);
}

async function deploy(operator,schedule){
  const {api}=operator;
  const {access}=await verifyPilot(operator);
  const receipt=await checkpoint(operator,true);
  const {state}=receipt;
  if(state.workspaceActive)throw Error("Use --publish to update existing workspaces");
  const store=journal(pilot.client);
  const data=store.read();
  if(!data||!same(data.resources,state))throw Error("RUDI receipts disagree");
  await inspect(operator,receipt);
  await ensureStorage(operator,receipt);
  await checkWorker(operator,state,access);
  if(schedule)await verifySchedule(api);
  const previousVersion=await livePilotVersion(api);
  const run=(sql,params)=>query(api,state.db,sql,params);
  await initialize(run);
  const choices=()=>run("SELECT * FROM project_tab_access ORDER BY project,email");
  const links=()=>run("SELECT * FROM project_signin_links ORDER BY project,email");
  const savedLinks=await links();
  const savedTabs=await choices();
  const existing=()=>run(`SELECT p.client,p.slug,p.active,p.revision,m.email,m.role,m.enabled FROM projects p
    LEFT JOIN members m ON p.slug=m.project ORDER BY p.slug,m.email`);
  const before=await existing();
  if(!before.some(row=>row.client===pilot.client&&row.active&&row.slug===pilot.slug&&row.role==="owner"&&row.enabled&&row.email===operator.email))
    throw Error("The original project owner was not verified");
  const save=changes=>{
    receipt.save(changes);
    data.resources={...state};
    store.write(data);
  };
  const workspace=await workspaceAccess(operator,{state,save},true);
  if(workspace.WORKSPACE_AUD===access.audience)throw Error("A separate audience is required");
  await inspect(operator,receipt);
  const manager=await migrateWorkspace(run);
  await probe(access.issuer);
  await prepareLog(run,operator.email);
  const previousTag=state.workerTag;
  await updatePilotEditor(operator,{state,save(changes){
    data.previousEditor={version:previousVersion,workerTag:previousTag};
    save({...changes,workspaceActive:true,tabDefaults:true});
  }},access,{...workspace,...manager});
  await inspect(operator,receipt);
  const verified=await verifyPilot(operator);
  if(!same(verified.access,access)||!same(await workspaceAccess(operator,receipt,false),workspace))
    throw Error("Unexpected Access change");
  if(!same(savedLinks,await links()))throw Error("Profile links changed during verification");
  if(!same(savedTabs,await choices()))throw Error("Tab permissions changed during verification");
  if(!same(before,await existing()))throw Error("Plan revisions or memberships changed during verification");
  await release(operator,{state,save(){}},access);
  await probe(access.issuer);
  if(schedule)await enableSchedule(api);
  console.log("Verified workspace deployment and sign-in gate. Task Manager enabled. Plan revisions and memberships preserved.");
}

export function activateWorkspace(operator,schedule=false){
  return exclusive(pilot.client,()=>deploy(operator,schedule));
}
