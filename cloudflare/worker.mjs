import {ownerActivity} from "./agent-inbox.mjs";
import {assignable,attributes,presentation,previewLayout} from "./initiative-policy.mjs";
import {managedPlan} from "./managed-plan.mjs";
import {alignMemberSections,memberDocument,memberSeries,mergeMemberTasks} from "./member-tasks.mjs";
import {sampleRoster} from "./sample-permissions.mjs";
import {stageDiagnostic,stageTick} from "./stage-health.mjs";
import {observed} from "./diagnostics.mjs";
import {reviewIntake,intakeBindings} from "./directory-intake.mjs";
import {operationBrowser} from "./operation-browser.mjs";
import {operationRequest} from "./operation-store.mjs";
import {whileAvailable} from "./recovery-gate.mjs";
import {sandbox,isolated,sampleAction} from "./sandbox.mjs";
import {createRemoteJWKSet,jwtVerify} from "jose";
import {webTabs,effectiveTabs,hasSchedule,hasWorkView,previewTabs,readPermissions,setPermissions} from "./permissions.mjs";
import {managePlan} from "./manager.mjs";
import {codexProgress} from "./codex-progress.mjs";
import {scheduled} from "./github.mjs";
import {githubSettings} from "./github-settings.mjs";
import {checkpointBatch,noCheckpoint} from "./version-checkpoints.mjs";
import {versionMenu} from "./version-reader.mjs";
import {versionRequest} from "./initiative-versions.mjs";
import {hosted,history,recordSave} from "./activity.mjs";
import {accept,guestEmail,sharingEnabled,workspaceUser} from "./invitations.mjs";
import {grantHuman} from "./grant-human.mjs";
import {mailConfigured} from "./project-email.mjs";
import {baseWorkspace,manageShares} from "./library-shares.mjs";
import {attachment,downloadBody,uploadFile,verifyNewFiles,verifySmallFiles} from "./online-files.mjs";
import {deliverFiles} from "./file-delivery.mjs";
import {webPrincipal} from "./web-principal.mjs";
import {workspaceRoute} from "./workspace-memberships.mjs";
import {workspaceProjects} from "./portal-schedules.mjs";
import {workspaceAction,guestSummary} from "./workspace.mjs";
import {relationshipCapabilities} from "./relationships.mjs";
import {organizationAccess,guestGrant} from "./workspace-accounts.mjs";
import {dropsSavedFields,encodePlan,retainTaskLinks,hasTaskPlanning} from "../src/plan.mjs";
import {keepPrerequisites} from "../src/prerequisites.mjs";
import {invalidPlan,savedPlan,decompose,maxBody,readSmallFiles,storeFiles} from "./storage.mjs";

const security={
  "Cache-Control":"private, no-store",
  "X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"DENY",
  "Referrer-Policy":"no-referrer",
  "Content-Security-Policy":"default-src 'none'; connect-src 'self'; img-src data: blob:; frame-src blob:; style-src 'unsafe-inline'; script-src 'sha256-"+PROJECTS_SCRIPT_HASH+"'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};
const reply=(status,body=null,type="text/plain")=>new Response(body,{status,headers:{...security,"Content-Type":type+"; charset=utf-8"}});
let cache;

async function identify(request,env,audience){
  const token=request.headers.get("Cf-Access-Jwt-Assertion");
  if(!token||!audience||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_ISSUER))return;
  if(cache?.issuer!==env.ACCESS_ISSUER){
    const issuer=env.ACCESS_ISSUER;
    cache={issuer,keys:createRemoteJWKSet(new URL(issuer+"/cdn-cgi/access/certs"))};
  }
  const {payload}=await jwtVerify(token,cache.keys,{algorithms:["RS256"],issuer:cache.issuer,
    audience,requiredClaims:["sub","email","exp","iat"]});
  if(payload.type!=="app"||typeof payload.sub!=="string"||!payload.sub||
    typeof payload.email!=="string"||!payload.email)return;
  return {email:payload.email.toLowerCase(),sub:payload.sub};
}

async function changeBody(request){
  const size=Number(request.headers.get("content-length"));
  if(!Number.isSafeInteger(size)||size<=0||size>maxBody)return;
  const body=await request.arrayBuffer();
  if(body.byteLength!==size)return;
  return JSON.parse(new TextDecoder().decode(body));
}

async function workflow(request,env,actor,slug,operationOnly=false){
  const length=Number(request.headers.get("content-length"));
  if(length>1450000)return reply(413);
  let input;
  try{input=await changeBody(request)}catch{return reply(400)}
  if(!input?.args||typeof input.name!=="string")return reply(400);
  if(length>32768&&(input.name!=="runs_update"||input.args.action!=="submit"||
      typeof input.args.file?.base64!=="string"||length-input.args.file.base64.length>32768))return reply(413);
  if(operationOnly&&(Object.keys(input).length!==2||input.args.action==="promote"||
      !["operations_work","workflows_list","workflows_save","runs_list","runs_read","runs_start","runs_update"].includes(input.name)))return reply(403);
  const data=await operationRequest(env,actor,input.name,input.args,slug);
  return reply(data.error?409:200,JSON.stringify(data),"application/json");
}

async function save(request,env,actor,project,tabs){
  if(project.role==="viewer"||project.role==="contributor"&&!hasSchedule(tabs)&&!(project.first&&tabs.includes("board")))return reply(403);
  let next,intake;
  try{
    const input=await changeBody(request);
    if(!input)return reply(413);
    if(input.revision!==project.revision)return reply(409);
    const saved=JSON.parse(project.document);
    if(project.role==="owner"){
      if(dropsSavedFields(saved,input))return reply(409);
    }else if(input.supportsTaskPlanning!==true&&hasWorkView(tabs)&&hasTaskPlanning(saved))return reply(409);
    const campaign=env.PROJECT_ROLES==="v1"&&env.CLIENT!=="rudi"&&saved.type==="campaign";
    const expectedType=env.CLIENT==="rudi-online"||campaign?saved.type:"project";
    const plan=project.role==="owner"?{...input.plan,tasks:keepPrerequisites(saved.tasks,input.plan.tasks,true)}:input.plan;
    next=await decompose(plan,project.slug,expectedType,env.CLIENT==="rudi-online",true);
  }catch(error){return invalidPlan(error,reply)}
  if(project.role==="contributor"){
    // Compare the normalized stored records before allowing any object write.
    const input=JSON.parse(next.document);
    const {tasks:edited,sections}=input;
    const full=JSON.parse(project.document);
    const visible=JSON.parse(memberDocument(project.document,tabs));
    alignMemberSections(full,visible,input);
    const protectedFields=({tasks,sections,...value})=>{
      if(value.library) value.library=retainTaskLinks(value.library,edited);
      return JSON.stringify(value);
    };
    const fields=protectedFields(input);
    if(fields!==protectedFields(visible)&&(project.tabs!==null||fields!==protectedFields(full)))return reply(403);
    // Merge only the writable schedule into the complete plan, preserving hidden records.
    const tasks=mergeMemberTasks(full.tasks,edited);
    if(!tasks)return reply(403);
    if(full.library)full.library=retainTaskLinks(full.library,tasks);
    try{next=await decompose({...full,tasks,sections},project.slug,full.type,env.CLIENT==="rudi-online",true)}catch(error){return invalidPlan(error,reply)}
  }else{
    if(project.role==="manager"){
      try{next=await managedPlan(project,tabs,next,env.CLIENT==="rudi-online")}catch{return reply(400)}
      if(!next)return reply(403);
    }
    if(hosted(env)&&actor.email===env.WORKSPACE_OWNER){
      const existing=JSON.parse(project.document).team;
      const added=JSON.parse(next.document).team.filter(m=>!existing.some(p=>m.name===p.name&&m.type===p.type));
      if(added.length){
        intake=await reviewIntake(env.DB,actor.email,added);
        if(intake.pending.length)return reply(409,JSON.stringify({reason:"reviewTeam"}),"application/json");
      }
    }
    if(env.CLIENT==="rudi-online"&&!await verifyNewFiles(env.FILES,project,next.document))return reply(400);
    if(!await verifySmallFiles(env.FILES,project,next))return reply(400);
    await storeFiles(env.FILES,next.files);
  }
  // The membership and revision must still match after the R2 writes.
  const revision=crypto.randomUUID();
  const audit=hosted(env);
  const versions=audit&&env.CLIENT==="rudi-online"&&(!env.ORGANIZATION||env.ORGANIZATION==="rudi")?
    await checkpointBatch(env.DB,env.WORKSPACE_OWNER,project,next.document,revision,"Editor"):noCheckpoint;
  const update=env.DB.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
    WHERE slug=? AND client=? AND active=1 AND revision=? AND EXISTS
    (SELECT 1 FROM members m LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
      WHERE m.project=projects.slug AND m.email=? AND m.role=? AND m.enabled=1 AND coalesce(a.revision,0)=?)${versions.sql} RETURNING revision`)
    .bind(next.document,revision,actor.sub,new Date().toISOString(),project.slug,env.CLIENT,
      project.revision,actor.email,project.membership,project.grantRevision,...versions.values);
  const result=audit
    ?await recordSave(env.DB,update,project,next.document,revision,intake?.guards,
      [...(intake?intakeBindings(env.DB,actor.email,project.slug,revision,intake.bindings):[]),...versions.statements]):await update.first();
  if(result?.revision!==revision)return reply(409);
  const response=reply(200,JSON.stringify({revision}),"application/json");
  return project.role==="owner"?savedPlan(response,next.document):response;
}

function portal(){
  const csp=security["Content-Security-Policy"].replace(PROJECTS_SCRIPT_HASH,PORTAL_HASH);
  return new Response(PORTAL_HTML,{headers:{...security,"Content-Security-Policy":csp,"Content-Type":"text/html; charset=utf-8"}});
}

async function guestPortal(request,env,actor,path){
  if(request.method==="GET"&&path==="/shared/portfolio")
    return (await guestSummary(env,actor)).plans.length>1?portal():reply(403);
  if(request.method==="GET"&&/^\/shared\/join\/[a-f0-9-]{36}$/.test(path))return portal();
  if(request.method!=="POST"||path!=="/shared/api")return reply(404);
  if(Number(request.headers.get("content-length"))>1024)return reply(413);
  let input;
  try{input=await changeBody(request)}catch{return reply(400)}
  if(input?.action==="identity")return reply(200,JSON.stringify({email:actor.email}),"application/json");
  if(["sharedPortfolio","portfolioLibrary"].includes(input?.action)){
    const data=await guestSummary(env,actor,input.action==="portfolioLibrary");
    if(data.plans.length<2)return reply(403);
    return reply(200,JSON.stringify(data.catalog??data),"application/json");
  }
  if(input?.action!=="accept")return reply(403);
  const {status,data}=await accept(env,actor,input.code);
  return reply(status,JSON.stringify(data),"application/json");
}

async function workspace(request,env,actor,path){
  const space=/^\/workspace\/spaces\/([a-f0-9-]{36})(?:\/(project|portfolio))?$/.exec(path);
  if(request.method==="GET"&&space){
    const dest=await workspaceRoute(env,actor,space[1],space[2]);
    if(!dest)return reply(404,"Workspace unavailable. Return to the RUDI workspace and check your sign-in.");
    return new Response(null,{status:302,headers:{...security,Location:dest}});
  }
  if(request.method==="GET"&&path==="/workspace/save/demo"&&new URL(request.url).origin==="https://workspace.learnrudi.com")
    return portal();
  if(request.method==="GET"&&/^\/workspace(?:\/(?:save|import|members\/w-[a-f0-9]{64}|join\/[a-f0-9-]{36}))?$/.test(path))
    return portal();
  if(request.method!=="POST"||path!=="/workspace/api")return reply(404);
  let input;
  try{input=await changeBody(request)}catch{return reply(400)}
  if(!input)return reply(413);
  if(env.sample&&!sampleAction(input?.action))return reply(403);
  const {status,data}=await workspaceAction(env,actor,input);
  return reply(status,JSON.stringify(data),"application/json");
}

async function managerRequest(request,env,actor,id){
  const planId=Number(id);
  if(!Number.isSafeInteger(planId))return reply(400);
  let input;
  if(request.method==="POST"){
    try{input=await changeBody(request)}catch{return reply(400)}
    if(!input)return reply(400);
  }
  const {status,data}=await managePlan(env,actor,planId,input);
  return reply(status,data?JSON.stringify(data):null,"application/json");
}

// A company address opens the first active initiative this person can use.
// The editor rechecks membership, role and tab permissions on the next request.
async function organizationHome(request,env){
  const actor=await identify(request,env,env.ACCESS_AUD).catch(()=>null);
  if(!actor)return reply(401);
  const row=await env.DB.prepare(
    `SELECT p.slug FROM projects p JOIN members m ON m.project=p.slug
      LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
      WHERE p.client=? AND p.active=1 AND m.email=? AND m.enabled=1
        AND (m.role='owner' OR a.tabs IS NULL OR json_array_length(a.tabs)>0)
      ORDER BY p.rowid LIMIT 1`
  ).bind(env.CLIENT,actor.email).first();
  if(!row||!/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(row.slug))return reply(403);
  return new Response(null,{status:302,headers:{...security,Location:"/projects/"+row.slug}});
}

async function serve(request,env){
  const url=new URL(request.url);
  const alias=env.sample||url.origin==="https://workspace.learnrudi.com";
  if(alias){
    if(!baseWorkspace(env))return reply(404);
    if(request.method==="GET"){
      if(url.search&&url.search!=="?__cf_access_message=membership_restricted")return reply(404);
      if(["/workspace","/workspace/"].includes(url.pathname))
        return new Response(null,{status:302,headers:{...security,Location:"/"+url.search}});
      if(url.pathname==="/")url.pathname="/workspace";
    }
    if(url.pathname!=="/workspace"&&!url.pathname.startsWith("/workspace/"))return reply(404);
  }else if(url.origin!=="https://"+env.HOST)return deliverFiles(request,env,url,changeBody);
  if(url.pathname==="/"&&request.method==="GET"&&!url.search&&env.PROJECT_ROLES==="v1"&&
    env.CLIENT!=="rudi"&&env.HOST===env.CLIENT+".learnrudi.com")return organizationHome(request,env);
  const workspaceHome=request.method==="GET"&&url.pathname==="/workspace";
  // Access can keep this marker on the return URL after a successful email login.
  if(url.search&&!(workspaceHome&&url.search==="?__cf_access_message=membership_restricted"))return reply(404);
  const guest=url.pathname.startsWith("/shared/");
  const online=url.pathname==="/workspace"||url.pathname.startsWith("/workspace/");
  const links=/^\/workspace\/plans\/(w-[a-f0-9]{64})\/file-links$/.exec(url.pathname);
  const shareEnv=baseWorkspace(env)&&online?env:null;
  const upload=shareEnv&&/^\/workspace\/plans\/(w-[a-f0-9]{64})\/uploads$/.exec(url.pathname);
  // One Library file by its ID, or every small file for a portable copy.
  const file=/^(\/(?:(?:workspace|shared)\/plans|projects)\/[^/]+)\/files(?:\/([a-zA-Z0-9_-]{1,80}))?$/.exec(url.pathname);
  if(file&&request.method!=="GET"||upload&&request.method!=="POST")return reply(405);
  const manager=env.TASK_MANAGER==="1"&&/^\/(?:projects|workspace)\/task-manager\/([1-9]\d*)$/.exec(url.pathname);
  const feed=/^(.*)\/activity(?:\/([1-9][0-9]{0,14}))?$/.exec(url.pathname);
  const github=/^(\/(?:projects|workspace\/plans)\/[^/]+)\/github$/.exec(url.pathname);
  const access=guest?/^(\/shared\/plans\/w-[a-f0-9]{64})\/permissions$/.exec(url.pathname):/^(\/(?:projects|workspace\/plans)\/[^/]+)\/(?:permissions|preview\/([1-9]\d{0,14})(?:\/draft\/([01]+)(?:\/([0-9-]{3,480}))?)?)$/.exec(url.pathname);
  const path=file?.[1]??feed?.[1]??github?.[1]??access?.[1]??url.pathname;
  // Only the delegated permissions route and file downloads are guest subroutes.
  const match=(guest?/^\/shared\/plans\/(w-[a-f0-9]{64})$/.exec(file?.[1]??access?.[1]??url.pathname):online?/^\/workspace\/plans\/(w-[a-f0-9]{64})$/.exec(path):
    /^\/projects\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9])$/.exec(path));
  if(github&&!match)return reply(404);
  if(feed&&(!match||request.method!=="GET"))return reply(404);
  if(guest){
    if(!sharingEnabled(env))return reply(404);
  }else if(online){
    if(!env.WORKSPACE_AUD||env.WORKSPACE_AUD===env.ACCESS_AUD||!env.WORKSPACE_OWNER||!env.WORKSPACE_DOMAIN)return reply(404);
  }else if(!match&&!manager)return reply(404);
  if(!["GET","POST"].includes(request.method))return reply(405);
  if(request.method==="POST"&&(request.headers.get("Origin")!==url.origin||
    request.headers.get("Content-Type")!==(upload?"application/octet-stream":"application/json")))return reply(403);
  const audience=guest?env.SHARED_AUD:online?env.WORKSPACE_AUD:env.ACCESS_AUD;
  const identity=await identify(request,env,audience).catch(()=>null);
  const actor=identity&&!guest&&baseWorkspace(env)?webPrincipal(env,identity,audience):identity;
  if(!actor)return workspaceHome?reply(401,alias?WORKSPACE_SIGN_IN.replace('href="/workspace"','href="/"'):WORKSPACE_SIGN_IN,"text/html"):reply(401);
  if(env.sample){
    if(actor.email!==env.login&&(!env.fallback||actor.email!==env.fallback))return reply(403);
    actor.email=env.WORKSPACE_OWNER;
    actor.sub="sample-owner";
  }
  if(baseWorkspace(env)&&!await organizationAccess(env.DB,actor.email))return reply(403);
  if(guest){
    if(!guestEmail(env,actor.email))return reply(403);
    if(!match)return guestPortal(request,env,actor,url.pathname);
  }
  if(online&&!workspaceUser(env,actor))return reply(403);
  const portfolioOwner=!guest&&baseWorkspace(env)&&actor.email===env.WORKSPACE_OWNER;
  if(url.pathname==="/workspace/agent-activity"){
    if(!portfolioOwner)return reply(403);
    let input;
    if(request.method==="POST"){
      if(Number(request.headers.get("content-length"))>10000)return reply(413);
      try{input=await changeBody(request)}catch{return reply(400)}
      if(!input?.action)return reply(400);
    }
    const result=await ownerActivity(env,actor,input);
    return reply(result.error?409:200,JSON.stringify(result),"application/json");
  }
  if(url.pathname==="/workspace/relationships/capabilities"){
    if(!portfolioOwner||env.sample)return reply(404);
    if(request.method!=="GET")return reply(405);
    // Only the verified base Worker has this route. No selector in request data.
    const result=await relationshipCapabilities(env,actor,{organization:"rudi",client:"rudi-online"});
    return reply(result.status,JSON.stringify(result.data??{}),"application/json");
  }
  const historyPage=/^\/workspace\/plans\/(w-[a-f0-9]{64})\/versions\/([1-9]\d{0,8})$/.exec(url.pathname);
  if(historyPage){
    if(!portfolioOwner||!actor.sub)return reply(403);
    if(request.method!=="GET")return reply(405);
    const saved=await versionMenu(env.DB,actor,historyPage[1],Number(historyPage[2]));
    if(!saved)return reply(404,"Saved version unavailable for this account.");
    // Derive recurring Operation limits exclusively from this historical snapshot.
    const snapshot={role:"viewer",revision:"history-"+saved.number,document:JSON.stringify(saved.plan)};
    return page(saved.plan,snapshot,saved.grant,
      ' data-preview="History"',null,saved);
  }
  const versions=/^\/workspace\/plans\/(w-[a-f0-9]{64})\/versions$/.exec(url.pathname);
  if(versions){
    if(!portfolioOwner||request.method!=="POST")return reply(403);
    if(Number(request.headers.get("content-length"))>8192)return reply(413);
    let input;
    try{input=await changeBody(request)}catch{return reply(400)}
    const {status,data}=await versionRequest(env,actor,versions[1],input);
    return reply(status,JSON.stringify(data),"application/json");
  }
  const flow=/^\/workspace\/plans\/(w-[a-f0-9]{64})\/workflows$/.exec(url.pathname);
  if(flow){
    if(!portfolioOwner||request.method!=="POST")return reply(403);
    return workflow(request,env,actor,flow[1]);
  }
  if(url.pathname==="/workspace/portfolio"){
    if(request.method!=="GET")return reply(405);
    if(!portfolioOwner)return reply(403);
    const data=await workspaceProjects(env.DB,actor.email,true,alias);
    if(data.projects.length<2)return reply(404,"Portfolio requires at least two active plans you own.");
    if(request.headers.get("Accept")==="application/json")return reply(200,safeData(data),"application/json");
    const html=PORTFOLIO_HTML.replace("~PORTFOLIO_DATA~",()=>safeData(data));
    return new Response(html,{headers:{...security,"Content-Type":"text/html; charset=utf-8",
      "Content-Security-Policy":PORTFOLIO_CSP}});
  }
  if(url.pathname==="/workspace/codex-progress"&&env.TASK_MANAGER==="1"&&baseWorkspace(env)){
    if(!portfolioOwner)return reply(403);
    let input;
    if(request.method==="POST"){
      if(Number(request.headers.get("content-length"))>2048)return reply(413);
      try{input=await changeBody(request)}catch{return reply(400)}
      if(!input)return reply(400);
    }
    const result=await codexProgress({...env,CLIENT:"rudi-online"},actor,input);
    return reply(result.status,JSON.stringify(result.data),"application/json");
  }
  if((online||guest)&&(match||manager))env={...env,CLIENT:"rudi-online",PROJECT_ROLES:"v1",
    directAccess:online&&sharingEnabled(env)&&actor.email===env.WORKSPACE_OWNER};
  if(upload)return reply(await uploadFile(request,shareEnv,actor,upload[1]));
  if(links){
    if(!shareEnv)return reply(404);
    let input;
    if(request.method==="POST"){
      if(Number(request.headers.get("content-length"))>2048)return reply(413);
      try{input=await changeBody(request)}catch{return reply(400)}
      if(!input)return reply(400);
    }
    const {status,data}=await manageShares(shareEnv,actor,links[1],input);
    return reply(status,JSON.stringify(data),"application/json");
  }
  if(manager)return managerRequest(request,env,actor,manager[1]);
  if(online&&!match)return workspace(request,env,actor,url.pathname);
  if(github){
    let input;
    if(request.method==="POST"){
      if(Number(request.headers.get("content-length"))>2048)return reply(413);
      try{input=await changeBody(request)}catch{return reply(400)}
      if(!input)return reply(400);
    }
    const {status,data}=await githubSettings(env,actor,match[1],input);
    return reply(status,JSON.stringify(data??{}),"application/json");
  }
  const target=hosted(env)&&{slug:match[1],client:env.CLIENT};
  if(feed){
    if(!target||actor.email!==env.WORKSPACE_OWNER)return reply(403);
    const result=await history(env,target,actor,Number(feed[2]??Number.MAX_SAFE_INTEGER));
    return result?reply(200,JSON.stringify(result),"application/json"):reply(403);
  }
  return projectRequest(request,env,actor,match[1],access,guest,file,portfolioOwner,alias);
}

async function projectRequest(request,env,actor,slug,access,guest,files,portfolioOwner,alias){
  const target=hosted(env);
  const roles=env.PROJECT_ROLES==="v1";
  const withId=env.TASK_MANAGER==="1"&&actor.email===env.WORKSPACE_OWNER;
  const project=await env.DB.prepare(`SELECT p.slug,p.document,p.revision,m.role,a.tabs,l.layout,coalesce(a.revision,0) AS grantRevision
    ${withId?",(SELECT plan_id FROM plan_ids WHERE project=p.slug) AS planId":""}
    FROM projects p JOIN members m ON m.project=p.slug
    LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
    LEFT JOIN original_tab_layouts l ON l.project=p.slug
    WHERE p.client=? AND p.slug=? AND p.active=1 AND m.enabled=1
    AND m.email=? ${guest?"AND "+guestGrant:""}`).bind(env.CLIENT,slug,actor.email).first();
  const permitted=roles?["owner","viewer","contributor"]:["owner"];
  if(!project||!permitted.includes(project.role))return reply(403,env.CLIENT==="rudi-online"?"This plan is unavailable for the current account.":null);
  const document=JSON.parse(project.document);
  const allowed=webTabs(document);
  const owner=project.role==="owner";
  project.membership=project.role;
  const grant=owner?null:presentation(effectiveTabs(allowed,project.tabs,project.layout,document.type),project.tabs,project.role);
  const tabs=grant?.tabs;
  if(!owner){
    if(!tabs.length)return reply(403,"No tabs are shared with this account.");
    project.role=grant.role;
    project.first=grant.first;
  }
  const manager=project.role==="manager";
  if(access){
    if(guest&&!manager)return reply(404);
    if(!roles||!owner&&!(manager&&tabs.includes("team")))return reply(403);
    if(access[2])return owner?preview(request,env,project,allowed,access):reply(403);
    return permissions(request,env,actor,project,manager?tabs:allowed);
  }
  if(request.method==="POST")return save(request,env,actor,project,tabs);
  if(!files&&wantsRenderer(request))return renderer();
  const visible=owner?project.document:memberDocument(project.document,tabs);
  const file=files?.[2]&&JSON.parse(visible).library?.items.find(item=>item.id===files[2]&&item.filename);
  if(files?.[2]&&!file)return reply(404);
  const body=file&&await downloadBody(env.FILES,project.slug,file);
  const contents=files&&!file&&await readSmallFiles(env.FILES,project.slug,visible);
  const active=await env.DB.prepare(`SELECT 1 FROM members m JOIN projects p ON p.slug=m.project
    LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
    WHERE m.project=? AND m.email=? AND m.enabled=1 AND m.role=? AND p.active=1 AND p.client=?
      AND p.revision=? AND coalesce(a.revision,0)=?`)
    .bind(project.slug,actor.email,project.membership,env.CLIENT,project.revision,project.grantRevision).first();
  if(!active)return reply(403);
  if(file)return body?attachment(body,file.filename,security):reply(404);
  if(contents)return reply(200,JSON.stringify(contents),"application/json");
  const activity=target&&owner&&actor.email===env.WORKSPACE_OWNER?' data-activity="enabled"':'';
  const menu=activity&&portfolioOwner&&env.CLIENT==="rudi-online"&&await versionMenu(env.DB,actor,slug);
  const versions=menu?' data-versions="enabled"':"";
  // The sandbox blocks saved-plan reports. Use the open copy without polling.
  const managerId=activity&&!env.sample&&project.planId?' data-manager-id="'+project.planId+'"':'';
  const controls=manager&&tabs.includes("team")?' data-permissions="managed"':owner?' data-permissions="'+(roles?"enabled":"owner-only")+'"':"";
  const sharing=env.CLIENT==="rudi-online"&&owner&&actor.email===env.WORKSPACE_OWNER?' data-file-links="owner"':'';
  let choices=portfolioOwner&&owner?await workspaceProjects(env.DB,actor.email,false,alias):null;
  if(guest){
    const {plans}=await guestSummary(env,actor);
    if(plans.length>1)choices={projects:plans.map(({slug})=>({slug})),
      links:{home:"/shared/portfolio",shared:true}};
  }
  return page(JSON.parse(visible),project,grant,activity+versions+managerId+controls+sharing,choices,menu);
}

async function permissions(request,env,actor,project,allowed){
  if(request.method==="GET"){
    const data=env.sample?sampleRoster(project,allowed):await readPermissions(env.DB,env.CLIENT,project,webTabs(JSON.parse(project.document)));
    if(project.role==="manager"){
      const viewers=data.viewers.filter(row=>assignable(row,allowed,actor));
      return reply(200,JSON.stringify({...data,viewers,allowed,managed:true}),"application/json");
    }
    const sharing=env.directAccess&&hosted(env)&&env.CLIENT==="rudi-online"?{canEmail:mailConfigured(env)}:null;
    return reply(200,JSON.stringify({...data,owner:actor.email,sharing}),"application/json");
  }
  if(Number(request.headers.get("content-length"))>65536)return reply(413);
  let input;
  try{input=await changeBody(request)}catch{return reply(400)}
  if(!input)return reply(400);
  if(project.role==="manager"&&input.action)return reply(403);
  const {status,data}=input.action==="grantHuman"
    ?await grantHuman(env,actor,project,allowed,input)
    :await setPermissions(env.DB,env.CLIENT,actor,project,allowed,input,hosted(env));
  return reply(status,JSON.stringify(data??{}),"application/json");
}

async function preview(request,env,project,allowed,access){
  if(request.method!=="GET")return reply(405);
  const id=Number(access[2]);
  let grant;
  if(env.sample){
    grant=sampleRoster(project,allowed).viewers.find(row=>row.id===id);
    if(!grant||access[3]&&access[3].length!==allowed.length)return reply(404);
    if(access[3])grant.tabs=allowed.filter((_,i)=>access[3][i]==="1");
  }else grant=await previewTabs(env.DB,env.CLIENT,project,id,allowed,access[3]);
  if(grant&&access[4])grant=previewLayout(access[4],allowed,grant.tabs);
  if(!grant)return reply(404);
  const {tabs}=grant;
  if(!tabs.length)return reply(200,"Preview · All tabs hidden. This sign-in cannot open the plan.");
  if(wantsRenderer(request))return renderer();
  const plan=JSON.parse(memberDocument(project.document,tabs));
  return page(plan,{...project,role:"viewer"},grant,' data-preview="'+(access[3]?"Draft":"Saved")+'"');
}

const rendererType="application/vnd.rudi.pdf-engine";
function wantsRenderer(request){
  return request.method==="GET"&&request.headers.get("Accept")===rendererType;
}
function renderer(){
  return new Response(PDF_ASSET,{headers:{...security,"Content-Type":rendererType}});
}

function safeData(data){
  return JSON.stringify(data).replaceAll("<","\\u003c");
}

function page(plan,project,grant,options,choices,menu){
  const versions=menu?'<script type="application/json" id="versionMenu">'+
    safeData({number:menu.number,rows:menu.rows,head:menu.head,stamp:menu.stamp,trash:menu.trash})+'</script>':"";
  const picker=choices?.projects.length>1&&choices.projects.some(p=>p.slug===project.slug)?
    '<script type="application/json" id="portalProjects">'+safeData(choices)+'</script>':"";
  const scope=grant?attributes(grant,options.includes("data-preview="))+memberSeries(project.document,plan):"";
  const html=PROJECTS_EDITOR.replace("<!-- PROJECT CHOICES -->",()=>picker+versions).replace('data-project-host="cloudflare"',
    'data-project-host="cloudflare" data-project-role="'+project.role+'"'+scope+options).replace('id="baseline">null</script>',()=>
    'id="baseline">'+encodePlan(plan,project.revision,true)+'</script>');
  const policy=security["Content-Security-Policy"].replace("; base-uri"," "+PDF_POLICY+"; base-uri");
  return new Response(html,{headers:{...security,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":policy}});
}

const fetchWorkspace=observed("workspace",(request,env)=>env.CUSTOMER_OPERATIONS!==undefined?
  operationBrowser(request,env,{identify,reply,page,workflow}):isolated(env)?
  sandbox(request,env,serve):whileAvailable(env,()=>serve(request,env)),
  reference=>reply(503,"Project temporarily unavailable. Reference "+reference+"."));

export default {
  scheduled(event,env,ctx){
    if(env.CUSTOMER_OPERATIONS!==undefined)return;
    if(isolated(env))return stageTick(event,env,workspace);
    return whileAvailable(env,()=>scheduled(event,env,ctx));
  },
  async fetch(request,env,ctx){
    if(env.CUSTOMER_OPERATIONS!==undefined||!isolated(env))return fetchWorkspace(request,env,ctx);
    const started=Date.now();
    const response=await fetchWorkspace(request,env,ctx);
    stageDiagnostic(request,env,ctx,response,started);
    return response;
  }
};
