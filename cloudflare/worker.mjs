import {createRemoteJWKSet,jwtVerify} from "jose";
import {managePlan} from "./manager.mjs";
import {scheduled} from "./github.mjs";
import {githubSettings} from "./github-settings.mjs";
import {hosted,history,recordSave} from "./activity.mjs";
import {workspaceAction} from "./workspace.mjs";
import {encodePlan} from "../src/plan.mjs";
import {decompose,hydrate,maxBody,storeFiles} from "./storage.mjs";

const security={
  "Cache-Control":"private, no-store",
  "X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"DENY",
  "Referrer-Policy":"no-referrer",
  "Content-Security-Policy":"default-src 'none'; connect-src 'self'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'sha256-"+PROJECTS_SCRIPT_HASH+"'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};
const reply=(status,body=null,type="text/plain")=>new Response(body,{status,headers:{...security,"Content-Type":type+"; charset=utf-8"}});
let cache;

async function identify(request,env){
  const token=request.headers.get("Cf-Access-Jwt-Assertion");
  if(!token||!env.ACCESS_AUD||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_ISSUER))return;
  if(cache?.issuer!==env.ACCESS_ISSUER){
    const issuer=env.ACCESS_ISSUER;
    cache={issuer,keys:createRemoteJWKSet(new URL(issuer+"/cdn-cgi/access/certs"))};
  }
  const {payload}=await jwtVerify(token,cache.keys,{algorithms:["RS256"],issuer:cache.issuer,
    audience:env.ACCESS_AUD,requiredClaims:["sub","email","exp","iat"]});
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

async function save(request,env,actor,project){
  if(project.role==="viewer")return reply(403);
  let next;
  try{
    const input=await changeBody(request);
    if(!input)return reply(413);
    if(input.revision!==project.revision)return reply(409);
    const expectedType=env.CLIENT==="rudi-online"?JSON.parse(project.document).type:"project";
    next=await decompose(input.plan,project.slug,expectedType);
  }catch{return reply(400)}
  if(project.role==="contributor"){
    // Compare the normalized stored records before allowing any object write.
    const protectedFields=document=>{
      const value=JSON.parse(document);
      delete value.tasks;
      delete value.sections;
      return JSON.stringify(value);
    };
    if(protectedFields(next.document)!==protectedFields(project.document))return reply(403);
  }else await storeFiles(env.FILES,next.files);
  // The membership and revision must still match after the R2 writes.
  const revision=crypto.randomUUID();
  const update=env.DB.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
    WHERE slug=? AND client=? AND active=1 AND revision=? AND EXISTS
    (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND role=? AND enabled=1) RETURNING revision`)
    .bind(next.document,revision,actor.sub,new Date().toISOString(),project.slug,env.CLIENT,project.revision,actor.email,project.role);
  const audit=hosted(env);
  const result=audit
    ?await recordSave(env.DB,update,project,next.document,revision):await update.first();
  return result?.revision===revision?reply(200,JSON.stringify({revision}),"application/json"):reply(409);
}

function portal(){
  const csp=security["Content-Security-Policy"].replace(PROJECTS_SCRIPT_HASH,PORTAL_HASH);
  return new Response(PORTAL_HTML,{headers:{...security,"Content-Security-Policy":csp,"Content-Type":"text/html; charset=utf-8"}});
}

async function workspace(request,env,actor,path){
  if(request.method==="GET"&&/^\/workspace(?:\/(?:save|import|members\/w-[a-f0-9]{64}|join\/[a-f0-9-]{36}))?$/.test(path))
    return portal();
  if(request.method!=="POST"||path!=="/workspace/api")return reply(404);
  let input;
  try{input=await changeBody(request)}catch{return reply(400)}
  if(!input)return reply(413);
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

async function serve(request,env){
  const url=new URL(request.url);
  if(url.origin!=="https://"+env.HOST)return reply(404);
  const workspaceHome=request.method==="GET"&&url.pathname==="/workspace";
  // Access can keep this marker on the return URL after a successful email login.
  if(url.search&&!(workspaceHome&&url.search==="?__cf_access_message=membership_restricted"))return reply(404);
  const online=url.pathname==="/workspace"||url.pathname.startsWith("/workspace/");
  const manager=env.TASK_MANAGER==="1"&&/^\/(?:projects|workspace)\/task-manager\/([1-9]\d*)$/.exec(url.pathname);
  const feed=/^(.*)\/activity(?:\/([1-9][0-9]{0,14}))?$/.exec(url.pathname);
  const github=/^(\/(?:projects|workspace\/plans)\/[^/]+)\/github$/.exec(url.pathname);
  const path=feed?.[1]??github?.[1]??url.pathname;
  const match=online?/^\/workspace\/plans\/(w-[a-f0-9]{64})$/.exec(path):
    /^\/projects\/([a-z0-9][a-z0-9-]{0,78}[a-z0-9])$/.exec(path);
  if(github&&!match)return reply(404);
  if(feed&&(!match||request.method!=="GET"))return reply(404);
  if(online){
    if(!env.WORKSPACE_AUD||env.WORKSPACE_AUD===env.ACCESS_AUD||!env.WORKSPACE_OWNER||!env.WORKSPACE_DOMAIN)return reply(404);
    env={...env,ACCESS_AUD:env.WORKSPACE_AUD};
    if(match||manager)env={...env,CLIENT:"rudi-online",PROJECT_ROLES:"v1"};
  }else if(!match&&!manager)return reply(404);
  if(!["GET","POST"].includes(request.method))return reply(405);
  if(request.method==="POST"&&(request.headers.get("Origin")!==url.origin||
    request.headers.get("Content-Type")!=="application/json"))return reply(403);
  const actor=await identify(request,env).catch(()=>null);
  if(!actor)return workspaceHome?reply(401,WORKSPACE_SIGN_IN,"text/html"):reply(401);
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
  // A portable Team profile is never a live grant. The original pilot remains owner-only.
  const withId=env.TASK_MANAGER==="1"&&actor.email===env.WORKSPACE_OWNER;
  const project=await env.DB.prepare(`SELECT p.slug,p.document,p.revision,m.role
    ${withId?",(SELECT plan_id FROM plan_ids WHERE project=p.slug) AS planId":""}
    FROM projects p JOIN members m
    ON m.project=p.slug WHERE p.client=? AND p.slug=? AND p.active=1 AND m.enabled=1
    AND m.email=?`).bind(env.CLIENT,match[1],actor.email).first();
  const roles=env.PROJECT_ROLES==="v1"?["owner","contributor","viewer"]:["owner"];
  if(!project||!roles.includes(project.role))return reply(403,online?"This plan is unavailable for the current account.":null);
  if(request.method==="POST")return save(request,env,actor,project);
  const plan=await hydrate(env.FILES,project.slug,project.document);
  if(online){
    const active=await env.DB.prepare(`SELECT 1 FROM members m JOIN projects p ON p.slug=m.project
      WHERE m.project=? AND m.email=? AND m.enabled=1 AND m.role=? AND p.active=1 AND p.client=? AND p.revision=?`)
      .bind(project.slug,actor.email,project.role,env.CLIENT,project.revision).first();
    if(!active)return reply(403);
  }
  const activity=target&&project.role==="owner"&&actor.email===env.WORKSPACE_OWNER?' data-activity="enabled"':'';
  const managerId=activity&&project.planId?' data-manager-id="'+project.planId+'"':'';
  const html=PROJECTS_EDITOR.replace('data-project-host="cloudflare"',
    'data-project-host="cloudflare" data-project-role="'+project.role+'"'+activity+managerId).replace('id="baseline">null</script>',()=>
    'id="baseline">'+encodePlan(plan,project.revision)+'</script>');
  return reply(200,html,"text/html");
}

export default {
  scheduled,
  async fetch(request,env){
    try{return await serve(request,env)}catch{return reply(503,"Project temporarily unavailable.")}
  }
};
