import {hosted} from "./activity.mjs";
import {saveHuman} from "./add-human.mjs";
import {canCreate,denied,result,notifyMember,projectLink} from "./invitations.mjs";
import {individualEmail,mailConfigured} from "./project-email.mjs";

const fields=new Set(["action","email","member","role","projectRevision","accessRole","tabs","sendInvite"]);

// A direct grant is an owner decision, independent of email delivery. Reuse
// accepted membership checks and revocation without issuing a join link.
export async function grantHuman(env,actor,project,allowed,input){
  if(!env.directAccess||!hosted(env)||env.CLIENT!=="rudi-online"||
     !canCreate(env,actor)||project.role!=="owner")return denied();
  const {member,role,accessRole,projectRevision,tabs,sendInvite}=input;
  const email=typeof input.email==="string"?input.email.trim().toLowerCase():"";
  if(email===actor.email)return denied();
  if(!individualEmail(email)||typeof member!=="string"||typeof role!=="string"||
     !["viewer","contributor"].includes(accessRole)||typeof sendInvite!=="boolean"||
     !Array.isArray(tabs)||!tabs.length||tabs.length!==new Set(tabs).size||!tabs.every(tab=>allowed.includes(tab))||
     Object.keys(input).some(key=>!fields.has(key)))return result(400);
  if(project.revision!==projectRevision)return result(409);
  if(sendInvite&&!mailConfigured(env))return result(503,{delivery:"unavailable"});

  const db=env.DB;
  const {slug}=project;
  const code=crypto.randomUUID();
  // Reject even a disabled grant or expired invitation. Restoring one must
  // follow the existing share flow so saved limits cannot be reset here.
  const condition=`NOT EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=?)
    AND NOT EXISTS (SELECT 1 FROM workspace_invites WHERE project=projects.slug AND email=?)
    AND NOT EXISTS (SELECT 1 FROM project_tab_access WHERE project=projects.slug AND email=?)`;
  const membership=next=>[
    db.prepare(`INSERT INTO members(project,email,role,enabled)
      SELECT slug,?,?,1 FROM projects WHERE slug=? AND revision=?`).bind(email,accessRole,slug,next),
    db.prepare(`INSERT INTO workspace_invites(project,email,code,role,state,expires)
      SELECT slug,?,?,?,'accepted',0 FROM projects WHERE slug=? AND revision=?`).bind(email,code,accessRole,slug,next),
    db.prepare(`INSERT INTO workspace_activity(project,actor,event,subject)
      SELECT slug,?,?,? FROM projects WHERE slug=? AND revision=?`).bind(actor.sub,"grant-"+accessRole,email,slug,next)
  ];
  const saved=await saveHuman(db,actor,project,env.CLIENT,{...input,email},{
    activity:true,condition,keys:[email,email,email],membership
  });
  if(saved.status!==200)return saved;
  let delivery="skipped";
  if(sendInvite){
    try{
      const notice=await notifyMember(env,actor,slug,email,code);
      delivery=notice.data?.delivery??"failed";
    }catch{delivery="failed"}
  }
  return result(200,{...saved.data,delivery,url:projectLink(env,slug,email)});
}
