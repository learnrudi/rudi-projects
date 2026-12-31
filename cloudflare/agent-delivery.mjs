// Separate deployment. No web session, owner token, task writer or plan reads.
import {readEvidence} from "./agent-evidence.mjs";
import {digest,eventReceipt,logActivity,validKey} from "./agent-store.mjs";
import {whileAvailable} from "./recovery-gate.mjs";

const reply=(status,body={})=>Response.json(body,{status,headers:{"Cache-Control":"no-store"}});
async function authenticate(env,request){
  const token=/^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization")??"")?.[1];
  if(!token)return;
  const key=await digest(token);
  const db=env.DB.withSession("first-primary");
  const device=await db.prepare("SELECT id,owner,role,project FROM agent_devices WHERE digest=? AND enabled=1")
    .bind(key).first();
  if(!device||device.owner!==env.WORKSPACE_OWNER)return;
  const grant={sql:` AND EXISTS(SELECT 1 FROM agent_devices d WHERE d.owner=l.owner AND d.project=p.slug
    AND d.enabled=1 AND d.id=? AND d.digest=? AND d.role=?)`,values:[device.id,key,device.role]};
  return {db,actor:{email:device.owner,device:device.id,role:device.role,sub:"device:"+device.id,grant}};
}

export async function deliver(request,env){
  if(!env.ACTIVITY_HOST||request.url!=="https://"+env.ACTIVITY_HOST+"/v1/events"||
    request.method!=="POST"||request.headers.has("Origin")||request.headers.has("Cookie"))return reply(404);
  if(request.headers.get("Content-Type")!=="application/json"||
    !/^[1-9]\d{0,3}$/.test(request.headers.get("Content-Length")??"")||
    Number(request.headers.get("Content-Length"))>4096)return reply(400);
  const auth=await authenticate(env,request);
  if(!auth)return reply(403);
  const input=await request.json().catch(()=>null);
  if(!input||input.organization!=="rudi")return reply(400);
  const {db,actor}=auth;
  if(input.action==="review"){
    const result=await readEvidence(db,actor,input);
    return result.error?reply(403):reply(200,result);
  }
  if(input.action==="receipt"&&validKey(input.eventId)){
    const result=await eventReceipt(db,actor,input.eventId);
    return result?reply(200,result):reply(404);
  }
  if(input.action!=="log"||Object.keys(input).some(k=>!["organization","action","id","event"].includes(k))||
    input.id!==undefined&&!validKey(input.id))return reply(400);
  const result=await logActivity(db,actor,input);
  return reply(result.conflict?409:result.error?403:200,result);
}

export default {async fetch(request,env){
  try{return await whileAvailable(env,()=>deliver(request,env))}
  catch{return reply(503)}
}};
