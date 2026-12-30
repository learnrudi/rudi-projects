import {observed} from "./diagnostics.mjs";
import {addSignin,membership,organization} from "./portal-memberships.mjs";
import {linkOwner} from "./workspace-summary.mjs";
import {editPerson} from "./portal-directory.mjs";
import {accountProfile} from "./workspace-profile.mjs";
import {whileAvailable} from "./recovery-gate.mjs";
import {createRemoteJWKSet,jwtVerify} from "jose";
import {managePlan} from "./manager.mjs";
import {recordSave,history} from "./activity.mjs";
import {dropsSavedFields,encodePlan} from "../src/plan.mjs";
import {keepPrerequisites} from "../src/prerequisites.mjs";
import {invalidPlan,savedPlan,checksum,decompose,hydrate,maxBody,readFileBytes,storeFiles} from "./storage.mjs";
import {initiativeAccess,sharedInitiatives} from "./portal-grants.mjs";
import {ownerDashboard,ownerLibrary,viewerDashboard} from "./portal-workspace.mjs";
import {ownerProjects,portfolioPage,workspaceLinks} from "./portal-schedules.mjs";
import {route,renderView} from "./portal-view.mjs";
import {webPrincipal} from "./web-principal.mjs";
import {portalSharing} from "./portal-approvals.mjs";
import {delegatedPage} from "./portal-delegation.mjs";
import {previewLayout} from "./initiative-policy.mjs";
import {permissions,viewerGrant,available} from "./portal-permissions.mjs";
import {decodeProfile,profileKey,themeCSS} from "./portal-profile.mjs";

const templates=PORTAL_TEMPLATES;
let cached;
async function settings(env){
  const digest=env.PORTAL_DIGEST;
  if(!/^[a-f0-9]{64}$/.test(digest))throw Error("Missing profile");
  if(cached?.digest===digest)return cached;
  const object=await env.FILES.get(profileKey(digest));
  if(!object||object.size>1800000)throw Error("Missing approved content");
  const profile=await decodeProfile(await object.arrayBuffer(),digest);
  const theme=themeCSS(profile.colors);
  const styled=html=>html.replace("/* PORTAL_THEME */",()=>theme);
  const editorPath="/projects/"+profile.slug;
  cached={...profile,digest,origin:"https://"+profile.host,editorPath,
    page:styled(templates.viewer),editor:styled(templates.editor),portfolio:styled(templates.portfolio),csp:templates.csp};
  return cached;
}
const headers={"cache-control":"private, no-store","x-frame-options":"DENY",
  "x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-robots-tag":"noindex, nofollow, noarchive",
  "permissions-policy":"camera=(), microphone=(), geolocation=()",
  "content-security-policy":"frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"};
function reply(status,body=null,type="text/plain; charset=utf-8",extra={}){
  return new Response(body,{status,headers:{...headers,"content-type":type,...extra}});
}
const json=(data,status=200)=>reply(status,JSON.stringify(data),"application/json");
let keys;
async function authenticate(req,env,dest){
  const token=req.headers.get("Cf-Access-Jwt-Assertion");
  const issuer=env.ACCESS_ISSUER;
  if(!token||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||
     !env.ACCESS_AUD||!env.VIEW_AUD||env.ACCESS_AUD===env.VIEW_AUD)return;
  if(keys?.issuer!==issuer)keys={issuer,jwks:createRemoteJWKSet(new URL(issuer+"/cdn-cgi/access/certs"))};
  const {payload}=await jwtVerify(token,keys.jwks,{algorithms:["RS256"],issuer,
    audience:dest.private?env.ACCESS_AUD:dest.guest?env.PORTAL_GUEST_AUD:env.VIEW_AUD,requiredClaims:["sub","email","exp","iat"]});
  if(payload.type!=="app"||typeof payload.email!=="string"||!payload.email||
    typeof payload.sub!=="string"||!payload.sub)return;
  return {email:payload.email.toLowerCase(),sub:payload.sub};
}

async function save(request,env,actor,record,{slug,client,origin}){
  if(request.headers.get("origin")!==origin||request.headers.get("content-type")!=="application/json")return reply(403);
  const length=Number(request.headers.get("content-length"));
  if(!Number.isSafeInteger(length)||length<=0||length>maxBody)return reply(413);
  let next;
  try{
    const bytes=await request.arrayBuffer();
    if(bytes.byteLength!==length)return reply(413);
    const input=JSON.parse(new TextDecoder().decode(bytes));
    if(input.revision!==record.revision)return reply(409);
    const saved=JSON.parse(record.document);
    if(dropsSavedFields(saved,input))return reply(409);
    const tasks=keepPrerequisites(saved.tasks,input.plan.tasks,true);
    next=await decompose({...input.plan,tasks},slug);
  }catch(error){return invalidPlan(error,reply)}
  await storeFiles(env.FILES,next.files);
  const revision=crypto.randomUUID();
  const update=env.DB.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
    WHERE slug=? AND client=? AND active=1 AND revision=? AND EXISTS
    (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND role='owner' AND enabled=1) RETURNING revision`)
    .bind(next.document,revision,actor.sub,new Date().toISOString(),slug,client,record.revision,actor.email);
  const saved=await recordSave(env.DB,update,record,next.document,revision);
  return saved?.revision===revision?savedPlan(json({revision}),next.document):reply(409);
}

async function ownerPage(request,env,actor,record,path,config){
  const {slug,client,editorPath:editor}=config;
  if(request.method==="POST")return save(request,env,actor,record,config);
  if(path.startsWith("/projects/task-manager/")){
    if(path!=="/projects/task-manager/"+record.planId)return reply(404);
    const result=await managePlan({...env,CLIENT:client},actor,record.planId);
    return json(result.data??{},result.status);
  }
  if(path!==editor){
    const cursor=path.split("/")[4];
    const page=await history(env,{slug,client},actor,cursor?Number(cursor):Number.MAX_SAFE_INTEGER);
    return page?json(page):reply(403);
  }
  const plan=await hydrate(env.FILES,slug,record.document);
  const choices=await ownerProjects(env.DB,actor.email,client);
  const options=JSON.stringify({projects:choices,links:workspaceLinks}).replaceAll("<","\\u003c");
  const html=config.editor.replace("~PORTAL_MODE~",config.privatePlan?"owner-only":"enabled")
    .replace("~PLAN_NUMBER~",String(record.planId))
    .replace("<!-- PORTAL PROJECTS -->",()=>'<script type="application/json" id="portalProjects">'+options+'</script>')
    .replace('id="baseline">null</script>',()=> 'id="baseline">'+encodePlan(plan,record.revision)+'</script>');
  return reply(200,html,"text/html; charset=utf-8",{"content-security-policy":config.csp});
}

async function ownerRecord(db,actor,client,slug,number){
  return db.prepare(`SELECT p.*,m.role,i.plan_id AS planId FROM projects p
    JOIN members m ON p.slug=m.project JOIN plan_ids i ON i.project=p.slug
    WHERE (CASE WHEN ? IS NULL THEN p.slug=? ELSE i.plan_id=? END)
    AND p.client=? AND p.active=1 AND m.role='owner' AND m.enabled=1 AND m.email=?`)
    .bind(number,slug,number,client,actor.email).first();
}
// The dashboard never embeds the owner's address or private profile.
async function ownerCard(request,env,actor,config){
  let input={action:"profile"};
  if(request.method==="POST"){
    if(request.headers.get("origin")!==config.origin||request.headers.get("content-type")!=="application/json")return reply(403);
    const length=Number(request.headers.get("content-length"));
    if(!Number.isSafeInteger(length)||length<=0||length>96000)return reply(413);
    try{input=await request.json()}catch{return reply(400)}
    if(input?.action==="addSignin"){
      const {status,data}=await addSignin(env,actor,config,input);
      return json(data??{},status);
    }
    if(["linkSelf","unlinkSelf"].includes(input?.action)){
      const {status,data}=await linkOwner(env,actor,input,config);
      return json(data||{},status);
    }
    if(["placePerson","renamePerson"].includes(input?.action)){
      if(!config.organization&&!await ownerRecord(env.DB,actor,config.client,config.slug,null))return reply(403);
      const {data,status}=await editPerson(env,actor,config,input);
      return json(data??{},status);
    }
    if(input?.action!=="saveProfile")return reply(400);
  }
  if(!config.organization&&!await ownerRecord(env.DB,actor,config.client,config.slug,null))return reply(403);
  const {status,data}=await accountProfile(env.DB,[env.ACCESS_ISSUER+"/"+config.client,actor.email],input);
  return data?json({...data,email:actor.email},status):reply(status);
}
async function serve(request,env){
  const url=new URL(request.url);
  const config={...await settings(env)};
  const {slug,client}=config;
  const dest=route(url,config);
  const sharing=portalSharing(env,config);
  if(!dest||dest.guest&&!sharing)return reply(404);
  const editor="/projects/"+(dest.ownerSlug??slug);
  const editable=!dest.private&&!dest.file&&["view","initiative","delegate"].includes(dest.page);
  if(request.method!=="GET"&&!(request.method==="POST"&&(editable||url.pathname===editor||dest.page==="access"||dest.page==="permissions"||dest.page==="profile")))return reply(405);
  const identity=await authenticate(request,env,dest).catch(()=>null);
  const actor=identity&&dest.private?webPrincipal(env,identity,env.ACCESS_AUD):identity;
  if(!actor)return reply(401);
  if(dest.private&&actor.email!==env.WORKSPACE_OWNER)return reply(403);
  config.organization=await organization(env.DB,client,env.WORKSPACE_OWNER);
  if(config.organization===null)return reply(403);
  const preview=dest.viewer??dest.previewId;
  let subject;
  if(config.organization){
    const ownerEntry=dest.entry&&actor.email===env.WEB_OWNER_ALTERNATE;
    const account=await membership(env.DB,client,ownerEntry?env.WORKSPACE_OWNER:actor.email);
    if(!account)return reply(403);
    const audience=dest.private?"owner":dest.guest?"guest":"viewer";
    const redirect=dest.entry&&(account.audience==="owner"||dest.guest&&account.audience==="viewer");
    if(account.audience!==audience&&!redirect)return reply(403);
    subject=preview?await membership(env.DB,client,null,preview):account;
    if(!subject)return reply(403);
  }
  // A verified address can select a destination, never a stronger session.
  // The destination verifies its own Access audience and current membership.
  if(dest.entry){
    if(actor.email===env.WORKSPACE_OWNER||actor.email===env.WEB_OWNER_ALTERNATE)
      return reply(302,null,undefined,{Location:"/projects/"});
    if(dest.guest&&(!subject||subject.audience==="viewer")){
      if(config.organization||(await viewerGrant(env.DB,config.review,slug,actor.email,undefined,undefined,false)).tabs.length||(await sharedInitiatives(env,config,actor.email,false)).length)return reply(302,null,undefined,{Location:slug==="workspace"?"/"+slug+"/workspace":"/workspace/home"});
    }
    // Otherwise the ordinary dashboard checks below enforce the grant, active
    // project and tab selection for this audience, including on every refresh.
  }
  function workspace(data){
    if(!data)return reply(403);
    if(request.headers.get("Accept")==="application/json")return json(data);
    const snapshot=JSON.stringify(data).replaceAll("<","\\u003c");
    const html=templates.workspace.html.replace("~WORKSPACE_DATA~",()=>snapshot);
    return reply(200,html,"text/html; charset=utf-8",{"content-security-policy":templates.workspace.csp});
  }
  if(dest.page==="profile")return ownerCard(request,env,actor,config);
  if(dest.page==="workspace"){
    if(!dest.primary)return workspace(await ownerDashboard(env.DB,actor.email,config));
    const projects=await ownerProjects(env.DB,actor.email,client);
    if(!projects.some(project=>project.slug===slug))return reply(403);
    return reply(302,null,undefined,{Location:config.editorPath});
  }
  if(dest.page==="ownerLibrary"){
    const list=await ownerLibrary(env.DB,actor.email,config);
    return list?json(list):reply(403);
  }
  if(dest.page==="portfolio"){
    const snapshot=request.headers.get("Accept")==="application/json";
    const html=await portfolioPage(env.DB,actor.email,config,snapshot?null:config.portfolio);
    if(snapshot&&html)return reply(200,html,"application/json; charset=utf-8");
    return html?reply(200,html,"text/html; charset=utf-8",{"content-security-policy":templates.portfolioCsp}):reply(403);
  }
  const separate=config.organization&&dest.project;
  const record=separate?null:dest.private?await ownerRecord(env.DB,actor,client,dest.ownerSlug??slug,dest.number??null):
    await env.DB.prepare("SELECT slug,revision,document,edited_at FROM projects WHERE slug=? AND client=? AND active=1").bind(slug,client).first();
  if(!record&&!(config.organization&&["dashboard","reader","initiative","access","delegate"].includes(dest.page)))return reply(403);
  const rendererType="application/vnd.rudi.pdf-engine";
  const engine=request.method==="GET"&&request.headers.get("Accept")===rendererType;
  const renderer=()=>reply(200,templates.pdfAsset,rendererType);
  if(dest.page==="editor"){
    if(engine&&url.pathname===editor)return renderer();
    return ownerPage(request,env,actor,record,url.pathname,{...config,slug:record.slug,
      editorPath:"/projects/"+record.slug,privatePlan:record.slug!==slug});
  }
  if(dest.page==="permissions"){
    const result=await permissions(request,env,actor,record,config);
    return result.data?json(result.data,result.status):reply(result.status);
  }
  if(dest.page==="access"){
    const project=await ownerRecord(env.DB,actor,client,dest.project,null);
    const result=await initiativeAccess(request,env,actor,config,project);
    return result.data?json(result.data):reply(result.status);
  }
  async function show(profile,entry,grant,guest){
    if(engine)return renderer();
    const result=await delegatedPage(request,env,actor,config,profile,entry,grant,dest);
    if(result?.html)return reply(200,result.html,"text/html; charset=utf-8",{"content-security-policy":config.csp});
    if(result)return result.data?json(result.data):reply(result.status);
    return reply(200,renderView(profile,entry,dest.private,grant?.tabs,dest.bits,guest,grant),"text/html; charset=utf-8");
  }
  if(["dashboard","reader","initiative"].includes(dest.page)||dest.page==="delegate"&&dest.project){
    const guest=sharing?!!dest.guest:undefined;
    const email=subject?.email??(dest.viewer?await env.DB.prepare("SELECT email FROM viewer_access WHERE project=? AND id=?")
      .bind(slug,dest.viewer).first("email"):actor.email);
    if(!email)return reply(403);
    const audience=dest.viewer?undefined:guest;
    if(dest.project){
      const [item]=await sharedInitiatives(env,config,email,audience,dest.project,dest.viewer);
      if(!item)return reply(403);
      if(dest.file){
        const file=item.files.find(f=>f.id===dest.file);
        if(!file)return reply(403);
        const bytes=await readFileBytes(env.FILES,dest.project,file.digest).catch(()=>null);
        return bytes?reply(200,bytes,"application/pdf"):reply(503);
      }
      return show(item.profile,item.record,item.grant,guest);
    }
    const visible=record?await viewerGrant(env.DB,config.review,slug,email,dest.viewer,undefined,audience,subject):{tabs:[]};
    if(!visible)return reply(403);
    const data=await viewerDashboard(env,email,config,record,visible,audience,dest.viewer);
    return data?workspace(data):reply(403,"No access to this content. Contact the initiative owner.");
  }
  let grant;
  if(!dest.private||dest.previewId!==undefined){
    if(!record)return reply(403);
    grant=await viewerGrant(env.DB,config.review,slug,actor.email,dest.previewId,dest.bits,sharing?!!dest.guest:undefined,subject);
    if(grant&&dest.layout)grant=previewLayout(dest.layout,available(config.review),grant.tabs);
    if(!grant)return reply(404);
    const {tabs}=grant;
    if(!tabs.length&&dest.private)return reply(200,"Preview · All tabs hidden. This sign-in cannot open the initiative or any files.");
    if(!tabs.length||dest.page==="pdf"&&!tabs.includes("library"))return reply(403,"No access to this content. Contact the initiative owner.");
  }
  if(dest.page==="pdf"){
    const object=await env.FILES.get("projects/"+slug+"/files/"+dest.digest);
    if(!object||object.size>1048576)return reply(503);
    const body=await object.arrayBuffer();
    if(await checksum(body)!==dest.digest)return reply(503);
    return reply(200,body,"application/pdf");
  }
  if(dest.page==="view"||dest.page==="delegate")return show(config,record,grant,dest.guest);
  return reply(404);
}
export default {fetch:observed("portal",async(request,env)=>{
  try{return await whileAvailable(env,()=>serve(request,env))}
  catch(error){
    if(request.method==="POST"&&error?.message?.includes("Review portal team"))return json({reason:"reviewTeam"},409);
    throw error;
  }
},reference=>reply(503,"Workspace temporarily unavailable. Reference "+reference+"."))};
