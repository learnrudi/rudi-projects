import {saveHuman} from "./add-human.mjs";
import {individualEmail,mailConfigured,sendProjectEmail} from "./project-email.mjs";

// New viewers verify their email on a portal-specific guest route. The
// original viewer and owner applications keep their separate audiences.
export function portalSharing(env,config){
  const ids=[env.PORTAL_GUEST_AUD,env.VIEW_AUD,env.ACCESS_AUD];
  if(!ids.every(id=>typeof id==="string"&&id&&id===id.trim())||new Set(ids).size!==ids.length||
     !env.WORKSPACE_OWNER||config.slug==="shared")return;
  return {viewerOnly:true,canEmail:mailConfigured(env)};
}

const fields=new Set(["action","email","member","role","projectRevision","accessRole","tabs","sendInvite"]);

export async function approveViewer(env,actor,project,config,input,allowed){
  const sharing=portalSharing(env,config);
  const {slug,client,origin,review}=config;
  if(!sharing||actor.email!==env.WORKSPACE_OWNER||project.role!=="owner"||
     project.slug!==slug||project.client!==client)return {status:403};
  const {accessRole,member,role,projectRevision,tabs,sendInvite}=input;
  const email=typeof input.email==="string"?input.email.trim().toLowerCase():"";
  if(email===actor.email||config.organization&&email===env.WEB_OWNER_ALTERNATE)return {status:403};
  if(input.action!=="grantHuman"||!individualEmail(email)||accessRole!=="viewer"||typeof member!=="string"||typeof role!=="string"||
    typeof sendInvite!=="boolean"||Object.keys(input).some(key=>!fields.has(key))||
    !Array.isArray(tabs)||!tabs.length||tabs.length!==new Set(tabs).size||
    !tabs.every(tab=>allowed.includes(tab)))return {status:400};
  if(projectRevision!==project.revision)return {status:409};
  if(sendInvite&&!sharing.canEmail)return {status:503,data:{delivery:"unavailable"}};

  const db=env.DB;
  const condition=`NOT EXISTS (SELECT 1 FROM viewer_access WHERE project=projects.slug AND email=?)
    AND NOT EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=?)`+
    (config.organization?` AND NOT EXISTS (SELECT 1 FROM portal_memberships
      WHERE client=projects.client AND email=? AND (enabled=0 OR audience<>'guest'))`:"");
  const selected=allowed.filter(key=>tabs.includes(key));
  // Insert an explicit, restricted grant with the profile, link and activity
  // in one transaction. A competing approval must never reset an older grant.
  const membership=next=>[
    ...(config.organization?[
      db.prepare(`INSERT INTO portal_memberships(client,email,audience,approved_by,approved_at)
        SELECT client,?,'guest',edited_by,edited_at FROM projects WHERE slug=? AND revision=?
        ON CONFLICT(client,email) DO NOTHING`).bind(email,slug,next),
      db.prepare(`INSERT INTO viewer_access(id,project,email,member,tabs,changed_by,changed_at)
        SELECT m.id,p.slug,m.email,'',?,p.edited_by,p.edited_at FROM projects p
        JOIN portal_memberships m ON m.client=p.client WHERE p.slug=? AND p.revision=? AND m.email=?
        AND m.enabled=1 AND m.audience='guest'`).bind(JSON.stringify(selected),slug,next,email)
    ]:[db.prepare(`INSERT INTO viewer_access(project,email,member,tabs,changed_by,changed_at)
      SELECT slug,?,'',?,edited_by,edited_at FROM projects WHERE slug=? AND revision=?`)
      .bind(email,JSON.stringify(selected),slug,next)]),
    db.prepare(`INSERT INTO portal_approvals(viewer_id,approved_by,approved_at)
      SELECT v.id,p.edited_by,p.edited_at FROM projects p JOIN viewer_access v ON p.slug=v.project
      WHERE p.slug=? AND p.revision=? AND v.email=?`).bind(slug,next,email)
  ];
  const saved=await saveHuman(db,actor,project,client,{...input,email,tabs:null},
    {activity:true,reviewed:true,condition,keys:config.organization?[email,email,email]:[email,email],membership});
  if(saved.status!==200)return saved;

  // Use the reviewed title and canonical client link. Never send an editor
  // URL, a login credential, private project data or a caller-supplied link.
  const url=origin+"/shared/"+slug+"/";
  let delivery="skipped";
  if(sendInvite){
    const title=String(review.title??"").replace(/[\r\n]+/g," ").trim()||"the shared initiative";
    const text=`You have view-only access to ${title} in RUDI Workspace.\n\nOpen the initiative\n${url}\n\nSign in with ${email} and enter the verification code sent to that address.\n\nIf you weren't expecting this invitation, you can ignore it.`;
    delivery=await sendProjectEmail(env,{to:email,subject:"RUDI Workspace invitation · "+title,text});
  }
  return {status:200,data:{...saved.data,delivery,url}};
}
