import {reply} from "./http.mjs";
import {linkPage} from "./link-page.mjs";

// The operator pins exactly one address pair. Neither a tool argument, a Team
// profile nor a directory label can introduce a login or change this mapping.
const pair="issuer=? AND owner=? AND alternate=? AND generation=?";
const keys=env=>[env.ACCESS_ISSUER,env.MCP_OWNER,env.MCP_ALTERNATE,env.MCP_GENERATION];
const linked=pair+" AND state='active' AND alternate_subject=?";
const configured=env=>env.MCP_ALTERNATE&&env.MCP_GENERATION&&env.MCP_ALTERNATE!==env.MCP_OWNER;

export async function principal(env,user){
  if(user.email===env.MCP_OWNER)return user;
  if(!configured(env)||user.email!==env.MCP_ALTERNATE)return;
  const values=[...keys(env),user.sub];
  const attempt=await env.DB.withSession("first-primary").prepare(
    "SELECT attempt FROM mcp_identity_links WHERE "+linked).bind(...values).first("attempt");
  if(!attempt)return;
  // Keep the real signed subject for the audit log and pin this exact proof
  // in the conditional D1 mutation, including retries after revocation.
  return {email:env.MCP_OWNER,sub:user.sub,proof:{attempt,values:[...values,attempt]}};
}

export async function identityStatus(env,actor){
  if(actor.proof)return {linked:true,signIn:"alternate"};
  const active=configured(env)&&await env.DB.withSession("first-primary").prepare(
    "SELECT 1 FROM mcp_identity_links WHERE "+pair+" AND state='active'").bind(...keys(env)).first();
  return {linked:Boolean(active),signIn:"primary"};
}

export function proofGuard(actor){
  if(actor.grant)return actor.grant;
  return actor.proof?{sql:" AND EXISTS (SELECT 1 FROM mcp_identity_links WHERE "+linked+" AND attempt=?)",
    values:actor.proof.values}:{sql:"",values:[]};
}

function action(row,primary,user){
  if(!row)return primary?"start":null;
  if(row.state==="active")return primary||row.alternate_subject===user.sub?"revoke":null;
  if(row.state==="revoked"||row.expires<=Date.now())return primary?"start":null;
  if(primary)return "cancel";
  return row.owner_subject!==user.sub?"confirm":null;
}

async function change(db,env,user,step,row){
  if(step==="start"){
    const id=crypto.randomUUID();
    const previous=row?.attempt??"";
    return db.prepare(`INSERT INTO mcp_identity_links
      (issuer,owner,alternate,generation,attempt,owner_subject,expires,state)
      VALUES(?,?,?,?,?,?,?,'pending') ON CONFLICT(issuer,owner) DO UPDATE SET
      attempt=excluded.attempt,owner_subject=excluded.owner_subject,alternate_subject=NULL,
      expires=excluded.expires,state='pending' WHERE attempt=? AND state<>'active' AND
      alternate=excluded.alternate AND generation=excluded.generation`)
      .bind(...keys(env),id,user.sub,Date.now()+600000,previous).run();
  }
  if(step==="confirm"){
    return db.prepare("UPDATE mcp_identity_links SET state='active',alternate_subject=? WHERE "+pair+
      " AND attempt=? AND state='pending' AND expires>? AND owner_subject<>?")
      .bind(user.sub,...keys(env),row.attempt,Date.now(),user.sub).run();
  }
  return db.prepare("UPDATE mcp_identity_links SET state='revoked' WHERE "+pair+" AND attempt=? AND state=?")
    .bind(...keys(env),row.attempt,row.state).run();
}

export async function identityPage(request,env,user){
  const primary=user.email===env.MCP_OWNER;
  if(!configured(env)||!primary&&user.email!==env.MCP_ALTERNATE)return reply(403);
  if(!["GET","POST"].includes(request.method))return reply(405);
  const db=env.DB.withSession("first-primary");
  const row=await db.prepare("SELECT attempt,owner_subject,alternate_subject,expires,state FROM mcp_identity_links WHERE "+pair)
    .bind(...keys(env)).first();
  const step=action(row,primary,user);
  if(request.method==="GET")return linkPage(env,user,step,row);
  if(!step||request.headers.get("Origin")!==new URL(request.url).origin||
     (request.headers.has("Sec-Fetch-Site")&&request.headers.get("Sec-Fetch-Site")!=="same-origin")||
     request.headers.get("Content-Type")!=="application/x-www-form-urlencoded")return reply(403);
  const fields=new URLSearchParams(await request.text());
  if(fields.size!==2||fields.get("step")!==step||fields.get("attempt")!==(row?.attempt??""))return reply(409);
  const result=await change(db,env,user,step,row);
  return result.meta.changes===1?reply(303,{Location:"/identity"}):reply(409);
}
