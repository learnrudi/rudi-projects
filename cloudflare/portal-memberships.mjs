import {individualEmail} from "./project-email.mjs";
import {portalSharing} from "./portal-approvals.mjs";

// The portal database belongs to one organization. Check enrollment on every
// request so an already-running Worker changes over with the migration.
export async function organization(db,client,owner){
  if(!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='portal_organizations'").first())return false;
  const row=await db.prepare("SELECT client,owner FROM portal_organizations").first();
  if(!row)return false;
  return row.client===client&&row.owner===owner?true:null;
}

export function membership(db,client,email,id){
  const key=id?"id=? AND audience<>'owner'":"email=?";
  return db.prepare("SELECT id,email,audience FROM portal_memberships WHERE client=? AND enabled=1 AND "+key)
    .bind(client,id||email).first();
}

// This is deliberately separate from granting a project. A new sign-in
// starts with no tabs, no profile links and no email delivery.
export async function addSignin(env,actor,config,input){
  if(!config.organization||!portalSharing(env,config)||actor.email!==env.WORKSPACE_OWNER)return {status:403};
  const email=typeof input.email==="string"?input.email.trim().toLowerCase():"";
  if(Object.keys(input).length!==2||!individualEmail(email))return {status:400};
  if(email===actor.email||email===env.WEB_OWNER_ALTERNATE)return {status:403};
  const saved=await env.DB.prepare(`INSERT INTO portal_memberships(client,email,audience,approved_by,approved_at)
    SELECT client,?,'guest',?,? FROM portal_memberships
    WHERE client=? AND email=? AND audience='owner' AND enabled=1
    ON CONFLICT DO NOTHING RETURNING id`)
    .bind(email,actor.sub,new Date().toISOString(),config.client,actor.email).first();
  return saved?{status:200,data:saved}:{status:409};
}
