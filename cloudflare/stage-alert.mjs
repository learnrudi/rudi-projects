// Temporary staging entry only. The normal web bundle never imports this file.
import {sampleOrigin,sampleOwner} from "./sandbox.mjs";
import {failure,probe as probeEvent,opaqueHex} from "./monitor-events.mjs";
import {incidentMonitor} from "./incident-state.mjs";
import {workspaceFrom} from "./invite-sender.mjs";
import {individualEmail} from "./project-email.mjs";

const endpoint=sampleOrigin+"/workspace/monitor-drill";
const reply=(status,phase)=>Response.json({phase},{status,headers:{"Cache-Control":"no-store"}});
const available=expiry=>Number.isSafeInteger(expiry)&&expiry>Date.now()&&expiry-Date.now()<=900_000;

function probeRequest(request){
  const body=JSON.stringify({action:"list"});
  return new Request(sampleOrigin+"/workspace/api",{method:"POST",body,headers:{
    "Content-Type":"application/json","Content-Length":String(body.length),Origin:sampleOrigin,
    "Cf-Access-Jwt-Assertion":request.headers.get("Cf-Access-Jwt-Assertion")??""
  }});
}

// The original Worker must verify the primary owner and return seeded D1 data.
// A redirect, fallback sign-in or unrelated HTTP 200 cannot confirm recovery.
async function healthy(response,build){
  if(response.status!==200||response.headers.get("X-Workspace-Build")!==build)return false;
  const data=await response.json();
  return data.email===sampleOwner&&data.plans?.some(p=>p.slug==="w-"+"1".repeat(64)&&p.role==="owner");
}

function envelope(to,run,event){
  const alert=event.event==="alert";
  const label=alert?"alert":"recovery";
  const detail=alert?"The staging sample list returned three distinct errors within five minutes.":
    "Two consecutive checks read the staging sample successfully. The exercise has recovered.";
  return {from:workspaceFrom,to,subject:"[TEST] RUDI Workspace staging "+label+" · "+run,
    text:[detail,"Controlled staging exercise. Production is unaffected. No action is needed.",
      "Drill "+run,"Build "+event.release,alert?"Support reference "+event.reference:""].filter(Boolean).join("\n\n")};
}

async function notify(mail,to,run,event){
  const receipt=await mail.send(envelope(to,run,event));
  if(typeof receipt?.messageId!=="string"||!receipt.messageId.trim())throw Error("Unconfirmed submission");
}

async function exercise(request,stage,settings,mail,app){
  const {run,release,build,expires,mode}=settings;
  const capture=mode==="capture";
  if(capture?mail!==undefined:mode!=="email"||typeof mail?.send!=="function")return reply(403,"closed");
  if(request.url!==endpoint||request.method!=="POST"||request.headers.get("Origin")!==sampleOrigin||
    (request.body!==null&&request.headers.get("Content-Length")!=="0")||!request.headers.has("Cf-Access-Jwt-Assertion")||
    typeof run!=="string"||request.headers.get("X-Workspace-Drill")!==run||!/^[a-f0-9]{32}$/.test(run)||
    !/^[a-f0-9]{20}$/.test(release)||!/^[a-f0-9]{40}$/.test(build)||build!==stage.STAGE_BUILD||
    !available(expires)||!individualEmail(stage.STAGE_OWNER))
    return reply(403,"closed");
  const primary={...stage};
  delete primary.STAGE_FALLBACK;
  const probe=env=>app.fetch(probeRequest(request),env);
  if(!await healthy(await probe(primary),build))return reply(403,"preflight");
  const key="stage-drills/v1/"+run;
  const files=stage.STAGE_FILES;
  const claimed=await files.put(key,"claimed",{onlyIf:new Headers({"If-None-Match":"*"})});
  if(!claimed)return reply(409,"already-claimed");
  const events=[];
  const observe=incidentMonitor();
  const route={service:"workspace",route:"workspace-api",release};
  // Only these internal subrequests see a failed store. Never alter real bindings.
  const broken={...primary,STAGE_FILES:{async get(){throw Error("Simulated storage failure")}}};
  let alerted=false;
  for(let i=0;i<4;i++){
    if(capture&&i)await new Promise(resolve=>setTimeout(resolve,10));
    const response=await probe(broken);
    const reference=response.headers.get("X-Workspace-Reference");
    if(response.status!==503||!opaqueHex(reference,32)||events.some(row=>row.reference===reference)||
       !(await response.text()).includes(reference))
      return reply(503,"fault-not-confirmed");
    const row={...route,event:failure,time:Date.now(),status:503,reference};
    events.push(row);
    if(capture)continue;
    const event=observe(row);
    if(!event)continue;
    if(alerted||event.event!=="alert"||!available(expires))return reply(503,"held");
    await notify(mail,stage.STAGE_OWNER,run,event);
    alerted=true;
    await files.put(key,"alert-accepted");
  }
  if(!capture&&!alerted)return reply(503,"no-alert");
  for(let i=0;i<2;i++){
    await new Promise(resolve=>setTimeout(resolve,100));
    if(!await healthy(await probe(primary),build))return reply(503,"unhealthy");
    const row={...route,event:probeEvent,time:Date.now(),status:200,reference:crypto.randomUUID().replaceAll("-","")};
    if(capture){
      events.push(row);
      continue;
    }
    const event=observe(row);
    if(!event)continue;
    if(i!==1||event.event!=="recovered"||!available(expires))return reply(503,"held");
    await notify(mail,stage.STAGE_OWNER,run,event);
    await files.put(key,"pair-accepted");
    return reply(200,"pair-accepted");
  }
  if(!capture||!available(expires))return reply(503,"unconfirmed");
  await files.put(key,"captured");
  return Response.json({phase:"captured",run,build,release,events},{headers:{"Cache-Control":"no-store"}});
}

export function rehearsal(workspace){
  return {async fetch(request,env,ctx){
    const {STAGE_DRILL,STAGE_DRILL_MAIL,...stage}=env;
    if(new URL(request.url).pathname!=="/workspace/monitor-drill")return workspace.fetch(request,stage,ctx);
    try{return await exercise(request,stage,JSON.parse(STAGE_DRILL),STAGE_DRILL_MAIL,workspace)}
    catch{return reply(503,"review-required")}
  }};
}
