import {mailConfigured,individualEmail,sendProjectEmail} from "./project-email.mjs";
import {unpackGrant} from "./initiative-policy.mjs";
import {webTabs,effectiveTabs} from "./permissions.mjs";

const client="rudi-online";
const validEmail=value=>typeof value==="string"&&value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
export const result=(status,data={})=>({status,data});
export const denied=()=>result(403);
export const audit=(db,slug,actor,event,subject)=>db.prepare(`INSERT INTO workspace_activity(project,actor,event,subject)
  SELECT ?,?,?,? WHERE changes()=1`).bind(slug,actor.sub,event,subject);

export function canCreate(env,actor){
  return validEmail(actor.email)&&actor.email===env.WORKSPACE_OWNER;
}
function invitedDomain(env,email){
  return validEmail(email)&&email.endsWith("@"+env.WORKSPACE_DOMAIN);
}

export function workspaceUser(env,actor){
  return canCreate(env,actor)||invitedDomain(env,actor.email);
}

// Only the base workspace can opt in. Never reuse either existing Access audience.
export function sharingEnabled(env){
  return env.CLIENT==="rudi"&&!!env.WORKSPACE_OWNER&&!!env.WORKSPACE_DOMAIN&&
    !!env.SHARED_AUD&&!!env.ACCESS_AUD&&!!env.WORKSPACE_AUD&&
    new Set([env.ACCESS_AUD,env.WORKSPACE_AUD,env.SHARED_AUD]).size===3;
}

export function guestEmail(env,email){
  return individualEmail(email)&&!workspaceUser(env,{email});
}

export function projectLink(env,slug,email){
  const path=invitedDomain(env,email)?"workspace":"shared";
  const host=path==="workspace"&&["rudi",client].includes(env.CLIENT)&&env.HOST==="rudi-projects.learnrudi.com"?
    "workspace.learnrudi.com":env.HOST;
  return "https://"+host+"/"+path+"/plans/"+slug;
}

// Read the current grant again before sending, including after a retry from
// Share project. Neither the destination URL nor message comes from the form.
export async function notifyMember(env,actor,slug,email,code){
  const row=await env.DB.prepare(`SELECT p.document,i.role,a.tabs,b.layout FROM projects p
    JOIN workspace_invites i ON i.project=p.slug AND i.email=? AND i.state='accepted' AND i.code=?
    JOIN members m ON m.project=p.slug AND m.email=i.email AND m.role=i.role AND m.enabled=1
    JOIN members o ON o.project=p.slug AND o.email=? AND o.role='owner' AND o.enabled=1
    LEFT JOIN project_tab_access a ON a.project=p.slug AND a.email=i.email
    LEFT JOIN original_tab_layouts b ON b.project=p.slug
    WHERE p.client=? AND p.slug=? AND p.active=1`).bind(email,code,actor.email,client,slug).first();
  if(!row||(!invitedDomain(env,email)&&row.tabs===null))return denied();
  const plan=JSON.parse(row.document);
  if(!effectiveTabs(webTabs(plan),row.tabs,row.layout,plan.type).length)return denied();
  const url=projectLink(env,slug,email);
  const role=unpackGrant(row.tabs).policy?.role??row.role;
  const access=role==="viewer"?"View only":role==="manager"?"Manager":"Contributor";
  const signIn=invitedDomain(env,email)?"Sign in to your workspace with "+email+".":
    "Sign in with "+email+" and enter the one-time code Cloudflare sends you.";
  const delivery=await sendProjectEmail(env,{to:email,subject:"Your RUDI Workspace invitation",
    text:["You have access to "+plan.name+" in RUDI Workspace.",access,"",
      "Open the initiative",url,"",signIn,
      "This link requires an approved account. If you weren’t expecting this invitation, you can ignore it."].join("\n")});
  return result(200,{delivery});
}

export async function accept(env,actor,code){
  if(typeof code!=="string"||!/^[-0-9a-f]{36}$/.test(code))return denied();
  const db=env.DB;
  const now=Date.now();
  const row=await db.prepare(`SELECT i.project FROM workspace_invites i JOIN projects p ON p.slug=i.project
    WHERE p.client=? AND p.active=1 AND i.email=? AND i.code=? AND i.state='pending' AND i.expires>?`)
    .bind(client,actor.email,code,now).first();
  if(!row)return denied();
  const [grant]=await db.batch([
    db.prepare(`INSERT INTO members(project,email,role,enabled)
      SELECT i.project,i.email,i.role,1 FROM workspace_invites i JOIN projects p ON i.project=p.slug
      WHERE p.client=? AND p.active=1 AND i.code=? AND i.email=? AND i.state='pending' AND i.expires>?
      ON CONFLICT(project,email) DO UPDATE SET role=excluded.role,enabled=1 WHERE members.role!='owner' AND members.enabled=0
      RETURNING project`)
      .bind(client,code,actor.email,Date.now()),
    db.prepare("UPDATE workspace_invites SET state='accepted' WHERE code=? AND changes()=1").bind(code),
    audit(db,row.project,actor,"accept",actor.email)
  ]);
  // The first grant also creates a sign-in. D1 counts trigger writes in
  // metadata, so use the row actually accepted by this statement.
  return grant.results?.[0]?.project===row.project?result(200,{slug:row.project}):denied();
}

function guestChoices(project){
  const plan=JSON.parse(project.document);
  return webTabs(plan).map(id=>({
    id,name:plan.tabs?.find(tab=>tab.id===id)?.name??(id==="gantt"?"Gantt":id[0].toUpperCase()+id.slice(1))
  }));
}

async function issue(db,actor,{slug,role},email,owner,keys,tabs){
  const code=crypto.randomUUID();
  const statements=[
    db.prepare(`INSERT INTO workspace_invites(project,email,code,role,state,expires)
      SELECT ?,?,?,?,'pending',? WHERE EXISTS (${owner}) AND NOT EXISTS
      (SELECT 1 FROM members WHERE project=? AND email=? AND enabled=1)
      ON CONFLICT(project,email) DO UPDATE SET code=excluded.code, role=excluded.role, state='pending', expires=excluded.expires`)
      .bind(slug,email,code,role,Date.now()+7*86400000,...keys,slug,email),
    audit(db,slug,actor,"invite-"+role,email)
  ];
  // The invitation and its initial limits commit together. A replacement link
  // must never silently restore tabs an owner removed, including a zero-tab grant.
  if(tabs)statements.push(db.prepare(`INSERT INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at)
    SELECT project,email,?,1,?,? FROM workspace_invites WHERE project=? AND email=? AND code=?
    ON CONFLICT(project,email) DO NOTHING`).bind(JSON.stringify(tabs),actor.sub,new Date().toISOString(),slug,email,code));
  const [sent]=await db.batch(statements);
  return sent.meta.changes===1?result(200,{code}):result(409);
}

async function guestInvite(db,actor,input,email,owner,keys,tabs,revision){
  const query="SELECT revision FROM project_tab_access WHERE project=? AND email=?";
  const saved=await db.prepare("SELECT revision,tabs FROM project_tab_access WHERE project=? AND email=?")
    .bind(input.slug,email).first();
  if(input.keepRevision!==undefined&&saved?.revision!==input.keepRevision)return result(409);
  if(saved&&input.tabs&&input.keepRevision===undefined){
    const savedTabs=unpackGrant(saved.tabs).keys;
    if(tabs.length!==savedTabs.length||!tabs.every(id=>savedTabs.includes(id)))
      return result(409,{savedTabs,revision:saved.revision});
  }
  const guard=owner+" AND p.revision=? AND coalesce(("+query+"),0)=?";
  return issue(db,actor,input,email,guard,[...keys,revision,input.slug,email,saved?.revision??0],tabs);
}

export async function manage(env,actor,input){
  const db=env.DB;
  const {action,slug,role}=input;
  if(!canCreate(env,actor)||typeof slug!=="string")return denied();
  const owner=`SELECT p.document,p.revision FROM projects p JOIN members m ON m.project=p.slug
    WHERE p.client=? AND p.slug=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'`;
  const keys=[client,slug,actor.email];
  const project=await db.prepare(owner).bind(...keys).first();
  if(!project)return denied();
  const enabled=sharingEnabled(env);
  if(action==="members"){
    const {results}=await db.prepare(`SELECT i.email,i.role,i.state,i.expires,i.code,a.tabs FROM workspace_invites i
      LEFT JOIN project_tab_access a ON a.project=i.project AND a.email=i.email
      WHERE i.project=? AND i.state!='revoked' ORDER BY i.email`).bind(slug).all();
    const {name,type="project"}=JSON.parse(project.document);
    const members=results.map(row=>({...row,role:unpackGrant(row.tabs).policy?.role??row.role,tabs:unpackGrant(row.tabs).keys??[]}));
    return result(200,{members,name,type,domain:env.WORKSPACE_DOMAIN,guestTabs:enabled?guestChoices(project):null,
      canEmail:enabled&&mailConfigured(env)});
  }
  const email=typeof input.email==="string"?input.email.trim().toLowerCase():"";
  const external=guestEmail(env,email);
  if((!external&&!invitedDomain(env,email))||email===actor.email)return result(400);
  if(action==="emailLink"){
    if(!enabled||!individualEmail(email)||typeof input.code!=="string"||!mailConfigured(env))return denied();
    return notifyMember(env,actor,slug,email,input.code);
  }
  if(action==="invite"&&["viewer","contributor"].includes(role)){
    if(!external)return issue(db,actor,input,email,owner,keys);
    if(!enabled)return result(400);
    const allowed=guestChoices(project).map(tab=>tab.id);
    const tabs=input.tabs===undefined?(role==="viewer"?["overview"]:["overview","tasks"]):input.tabs;
    if(!Array.isArray(tabs)||!tabs.length||new Set(tabs).size!==tabs.length||
      !tabs.every(id=>allowed.includes(id)))return result(400);
    return guestInvite(db,actor,input,email,owner,keys,tabs,project.revision);
  }
  if(action!=="revoke"||typeof input.code!=="string")return result(400);
  const [revoked]=await db.batch([
    db.prepare(`UPDATE workspace_invites SET state='revoked' WHERE project=? AND email=? AND code=?
      AND state!='revoked' AND EXISTS (${owner})`).bind(slug,email,input.code,...keys),
    audit(db,slug,actor,"revoke",email),
    db.prepare("DELETE FROM project_signin_links WHERE project=? AND email=? AND changes()=1").bind(slug,email),
    db.prepare(`UPDATE members SET enabled=0 WHERE project=? AND email=? AND role!='owner'
      AND EXISTS (SELECT 1 FROM workspace_invites WHERE code=? AND project=? AND email=? AND state='revoked')
      AND EXISTS (${owner})`).bind(slug,email,input.code,slug,email,...keys),
    // Never revive a delegated role on a later invitation.
    db.prepare("UPDATE project_tab_access SET tabs=json_remove(tabs,'$[#-1]'),revision=revision+1 WHERE project=? AND email=? AND changes()=1 AND json_type(tabs,'$[#-1]')='object'")
      .bind(slug,email)
  ]);
  return revoked.meta.changes===1?result(200):result(409);
}
