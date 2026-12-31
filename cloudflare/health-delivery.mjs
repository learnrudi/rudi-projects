import {workspaceFrom} from "./invite-sender.mjs";
import {individualEmail} from "./project-email.mjs";
import {monitorRoute,opaqueHex,retentionMs} from "./monitor-events.mjs";

export async function digest(text){
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,"0")).join("");
}

export const firstWrite={onlyIf:{etagDoesNotMatch:"*"}};
const key=(root,id,time,kind)=>root+"receipts/"+time+"-"+id+"-"+kind;
const alertId=(deployment,route,reference)=>digest([deployment,"workspace",route,reference].join(":"));
export async function transition(deployment,change,active){
  const {route,time,event,reference}=change;
  if(event==="alert"){
    active[route]={id:await alertId(deployment,route,reference),time};
  }
  const pair=active[route];
  if(!pair)throw Error("Missing alert identity");
  const item={...change,incidentId:pair.id,opened:pair.time};
  if(event==="recovered")delete active[route];
  return item;
}

async function approved(env,config,item,now){
  const {recipient,sendFrom,deployment}=config;
  const {incidentId:id,route,release,reference,service,event,time,opened}=item;
  if(config.mode!=="deliver"||!env.HEALTH_MAIL?.send||!individualEmail(recipient)||
    !recipient.endsWith("@learnrudi.com")||await digest(recipient)!==config.recipientHash||
    !Number.isSafeInteger(sendFrom)||!Number.isSafeInteger(time)||!Number.isSafeInteger(opened)||
    opened<sendFrom||time>now||time<=now-retentionMs||opened<=now-retentionMs||
    !opaqueHex(id,64)||!opaqueHex(release,20)||service!=="workspace")return false;
  if(route==="monitoring"){
    if(release!==config.release||!Number.isSafeInteger(config.start)||opened<config.start||
       opened%60000||time%60000)return false;
    const ref=(await digest([deployment,config.version,route,opened].join(":"))).slice(0,32);
    if(id!==await alertId(deployment,route,ref))return false;
    return event==="alert"?time===opened&&reference===ref:
      event==="recovered"&&time>opened&&reference===undefined;
  }
  if(!monitorRoute(service,route))return false;
  if(event==="alert")return opened===time&&opaqueHex(reference,32)&&id===await alertId(deployment,route,reference);
  return event==="recovered"&&route==="workspace-api"&&time>opened&&reference===undefined;
}

function envelope(to,item,test){
  const {event,route,release,reference,incidentId}=item;
  const label=event==="alert"?"alert":"recovery";
  if(test)return {from:workspaceFrom,to,subject:"[TEST] RUDI Workspace "+label+" · "+test,
    text:["One controlled delivery exercise. No real outage.","Test "+test,"Build "+release,label].join("\n")};
  if(route==="monitoring"){
    const issue=event==="alert";
    const detail=issue?"At least two scheduled observations were missing within five minutes. Workspace availability is uncertain.":
      "Two consecutive scheduled checks succeeded. Monitoring coverage has resumed.";
    return {from:workspaceFrom,to,subject:"RUDI Workspace monitoring "+(issue?"gap":"restored"),
      text:[detail,"Check time "+new Date(item.time).toISOString(),"Build "+release,"Incident "+incidentId].join("\n")};
  }
  const detail=event==="alert"?"Three server failures in five minutes. Support reference "+reference:
    "Two private synthetic reads succeeded on the same build.";
  return {from:workspaceFrom,to,subject:"RUDI Workspace "+label+" · "+route,
    text:[detail,"Build "+release,"Incident "+incidentId].join("\n")};
}

// The provider has no assumed retry guarantee. A durable conditional claim
// precedes each send. Only a separately written acknowledgment permits recovery.
async function submit(env,config,item,now,test){
  const {HEALTH_STORE:files}=env;
  const {root}=config;
  if(!await approved(env,config,item,now))return "held";
  const {incidentId:id,time,opened,event}=item;
  const ack=key(root,id,time,event+"-accepted");
  if(await files.head(ack))return "duplicate";
  if(event==="recovered"&&!await files.head(key(root,id,opened,"alert-accepted")))return "held";
  if(!await files.put(key(root,id,time,event+"-claimed"),"claimed",firstWrite))return "review";
  try{
    const result=await env.HEALTH_MAIL.send(envelope(config.recipient,item,test));
    const proof=result?.messageId;
    if(typeof proof!=="string"||proof.length>512||!proof.trim()||/[\x00-\x1f\x7f]/.test(proof))return "review";
    const fingerprint=await digest(proof.trim());
    // A provider acknowledgment cannot prove two different sends. Reserve
    // its digest first. A lost second write stays ambiguous and is never retried.
    if(!await files.put(root+"provider/"+fingerprint,ack,firstWrite))return "review";
    if(!await files.put(ack,fingerprint,firstWrite))return "review";
    return "accepted";
  }catch{return "review"}
}

export function deliver(env,config,item,now){
  return submit(env,config,item,now,null);
}

// Exactly one attempt per approved deployment. A timeout, crash, or missing
// acknowledgment permanently holds that attempt for manual reconciliation.
export async function exercise(env,p,now){
  const {root,deployment,release,exerciseId:id,until}=p;
  if(p.mode!=="exercise"||!opaqueHex(id,32)||!Number.isSafeInteger(until)||
     now>=until||now-1<p.sendFrom||until-p.sendFrom>900000)return "held";
  const files=env.HEALTH_STORE;
  const guard=root+"exercise";
  if(!await files.put(guard,JSON.stringify({id,time:now,release}),firstWrite))return "duplicate";
  const active={},route="workspace-api",service="workspace";
  const make=(event,time,extra)=>transition(deployment,{event,service,route,release,time,...extra},active);
  const alert=await make("alert",now-1,{reference:id});
  const recovery=await make("recovered",now,{});
  const policy={...p,mode:"deliver"};
  if(await submit(env,policy,alert,now,id)!=="accepted")return "review";
  if(await submit(env,policy,recovery,now,id)!=="accepted")return "review";
  return "pair-accepted";
}
