import {packGrant,unpackGrant} from "./initiative-policy.mjs";
import {putMember} from "../src/plan.mjs";
import {appendEvents} from "./activity.mjs";
import {maxRow} from "./storage.mjs";

// A blank email uses the regular profile editor. This operation can only
// attach a *currently enabled* sign-in. Never create a grant or accept an invite.
export async function addLinkedHuman(db,actor,project,client,targets,input,{allowed,activity}){
  const {email,id,member,role,accessRole,revision,projectRevision,tabs,confirmHideAll}=input;
  const reviewed=targets==="viewer_access";
  if(project.role!=="owner"||actor.email===email)return {status:403};
  if(!Number.isSafeInteger(id)||id<=0||typeof email!=="string"||!email||
    !Number.isSafeInteger(revision)||revision<0||typeof member!=="string"||typeof role!=="string"||
    !["viewer","contributor","manager"].includes(accessRole)||
    Object.keys(input).some(k=>!["action","id","email","member","role","accessRole","revision","projectRevision","tabs","confirmHideAll"].includes(k)))
    return {status:400};
  // null means keep the exact stored choice, including implicit defaults.
  if(tabs!==null&&(!Array.isArray(tabs)||!tabs.every(key=>allowed.includes(key))||
    new Set(tabs).size!==tabs.length||(!tabs.length&&confirmHideAll!==true)))return {status:400};
  if(projectRevision!==project.revision)return {status:409};

  const grant=reviewed?"":"LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email";
  // A profile link may preserve a delegated role, never set or widen it.
  const current=await db.prepare("SELECT "+(reviewed?"m.tabs,'viewer' AS role":"a.tabs,m.role")+" FROM "+targets+" m "+grant+
    " WHERE m.project=? AND m.id=? AND m.email=?").bind(project.slug,id,email).first();
  if(!current)return {status:409};
  const {policy}=unpackGrant(current.tabs);
  if((policy?.role??current.role)!==accessRole)return {status:reviewed?400:409};
  const check=reviewed?"m.revision=?":"m.pending=0 AND m.role=? AND coalesce(a.revision,0)=?";
  const condition=`EXISTS (SELECT 1 FROM ${targets} m ${grant}
      WHERE m.project=projects.slug AND m.id=? AND m.email=? AND ${check})`;
  const keys=[id,email,...(reviewed?[]:[current.role]),revision];
  const order=policy&&tabs?.length?{role:policy.role,first:tabs.includes(policy.first)?policy.first:tabs[0]}:undefined;
  return saveHuman(db,actor,project,client,input,{activity,reviewed,condition,keys,order});
}

// All paths use one revision-guarded D1 transaction. Grant handlers supply
// any additional membership statements. SQL predicates are server-owned.
export async function saveHuman(db,actor,project,client,input,{activity,reviewed,condition,keys,membership,order}){
  const {email,member,role,tabs,revision=0,projectRevision}=input;
  const plan=JSON.parse(project.document);
  try{
    // D1 holds immutable object references, not editable library bytes.
    // Validate the new member with the editor rules and retain all other fields.
    const {library,...editable}=plan;
    const person=putMember(editable,{name:member,role,type:"human"}).team.at(-1);
    plan.team.push(person);
  }catch{return {status:400}}
  const document=JSON.stringify(plan);
  if(new TextEncoder().encode(document).length>maxRow)return {status:413};

  const {slug}=project;
  const next=crypto.randomUUID(),link=crypto.randomUUID(),now=new Date().toISOString();
  const name=plan.team.at(-1).name;
  // Only a successful update can produce the new unique revision.
  const update=db.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
    WHERE slug=? AND client=? AND active=1 AND revision=?
    AND EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND enabled=1 AND role='owner')
    AND ${condition}
    AND NOT EXISTS (SELECT 1 FROM project_signin_links WHERE project=projects.slug AND (email=? OR member=?))
    RETURNING revision`).bind(document,next,actor.sub,now,slug,client,projectRevision,actor.email,
      ...keys,email,name);
  const batch=[update,db.prepare(`INSERT INTO project_signin_links(project,email,member,link_id)
    SELECT slug,?,?,? FROM projects WHERE slug=? AND revision=?`).bind(email,name,link,slug,next)];
  if(tabs!==null){
    const values=[packGrant({tabs,policy:order}),revision+1,actor.sub,now];
    batch.push(reviewed?
      db.prepare(`UPDATE viewer_access SET member='',tabs=?,revision=?,changed_by=?,changed_at=?
        WHERE project=? AND email=? AND EXISTS (SELECT 1 FROM projects WHERE slug=? AND revision=?)`)
        .bind(...values,slug,email,slug,next):
      db.prepare(`INSERT INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at)
        SELECT slug,?,?,?,?,? FROM projects WHERE slug=? AND revision=?
        ON CONFLICT(project,email) DO UPDATE SET tabs=excluded.tabs,revision=excluded.revision,
          changed_by=excluded.changed_by,changed_at=excluded.changed_at`).bind(email,...values,slug,next));
  }
  if(membership)batch.push(...membership(next));
  if(activity){
    const details={kind:"edit",role:project.role,fields:["team"],changes:[]};
    const event=appendEvents(slug,next,[{key:"edit:"+next,details}]);
    batch.push(db.prepare(event.sql).bind(...event.params));
  }
  const [saved]=await db.batch(batch);
  if(saved.results[0]?.revision!==next)return {status:409};
  return {status:200,data:{revision:next,linkId:link}};
}
