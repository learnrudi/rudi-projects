import {bounds} from "../src/display.mjs";
import {portalTabs} from "./portal-profile.mjs";

export const initiativeTabs=portalTabs.filter(tab=>tab!=="library");

// Freeze only the fields the owner reviewed. Subsequent edits may move existing
// work or update its status, but cannot publish a new person, label, task or file.
function projection(config,plan){
  const [first,last]=bounds(plan);
  const rows=[],groups=[],meetings=[];
  for(const {id,name,group,kind} of plan.tasks){
    if(kind==="meeting"){meetings.push({id,title:name});continue}
    if(!groups.includes(group))groups.push(group);
    rows.push({id,kind,title:name,group:groups.indexOf(group),team:""});
  }
  const team=plan.team.filter(m=>m.type==="human").map(({name,role})=>({name,role}));
  const review={tabs:{...config.review.tabs,library:"hidden"},client:config.review.client,title:plan.name,
    period:first+" – "+last,first,last,objective:"",groups,rows,caveat:"",meetings:[],
    workspace:{team,documents:[]}};
  return {review,meetings};
}

export async function hasGrants(db){
  return !!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='portal_initiative_access'").first();
}

// These predicates apply to both the dashboard and every direct initiative URL.
// A name alone never grants access. The original approved seat, email, audience,
// current client, active owner and a current human assignment must all agree.
const joined=` FROM portal_initiative_access g
  JOIN viewer_access v ON v.id=g.viewer_id AND v.email=g.email
  JOIN projects p ON p.slug=g.project
  JOIN members m ON m.project=p.slug AND m.enabled=1 AND m.role='owner'
  WHERE v.project=? AND p.slug<>v.project AND p.active=1 AND p.client=? AND m.email=?
  AND EXISTS (SELECT 1 FROM json_each(p.document,'$.team') h
    WHERE h.value->>'$.type'='human' AND h.value->>'$.name'=g.member)
  AND NOT EXISTS (SELECT 1 FROM project_signin_links l WHERE l.project=p.slug AND l.member=g.member)`;

export async function ownerGrants(db,config,email){
  if(!await hasGrants(db))return [];
  const {results}=await db.prepare("SELECT g.project,g.member,v.email"+joined)
    .bind(config.slug,config.client,email).all();
  return results;
}

export async function sharedInitiatives(env,config,email,guest,slug=null){
  if(!await hasGrants(env.DB))return [];
  const scope=guest===undefined?"":` AND ${guest?"":"NOT"} EXISTS
    (SELECT 1 FROM portal_approvals a WHERE a.viewer_id=v.id) `+(guest?"AND v.tabs IS NOT NULL":"");
  const {results}=await env.DB.prepare(`SELECT g.member,g.snapshot,p.slug,p.document,p.edited_at`+joined+
    " AND v.email=? AND (? IS NULL OR p.slug=?)"+scope+" ORDER BY p.slug")
    .bind(config.slug,config.client,env.WORKSPACE_OWNER,email,slug,slug).all();
  return results.map(record=>{
    const {review,meetings}=JSON.parse(record.snapshot);
    review.workspace.branding=config.review.workspace.branding;
    const profile={slug:record.slug,page:config.page,review,meetings,
      home:guest?"/shared/"+config.slug+"/workspace":"/"+config.slug+"/workspace"};
    return {record,profile,tabs:initiativeTabs};
  });
}

async function choices(env,config,project){
  const {results}=await env.DB.prepare(`SELECT v.id,v.email,v.revision,l.member,
      g.member AS assigned,g.version
    FROM viewer_access v LEFT JOIN project_signin_links l ON l.project=v.project AND l.email=v.email
    LEFT JOIN portal_initiative_access g ON g.project=? AND g.viewer_id=v.id AND g.email=v.email
    WHERE v.project=? AND v.email NOT IN (?,?) ORDER BY v.email`)
    .bind(project.slug,config.slug,env.WORKSPACE_OWNER,env.WEB_OWNER_ALTERNATE||"").all();
  const snapshot=projection(config,JSON.parse(project.document));
  const {results:linked}=await env.DB.prepare("SELECT member FROM project_signin_links WHERE project=?").bind(project.slug).all();
  const taken=new Set([...linked.map(v=>v.member),...results.map(v=>v.assigned)]);
  const people=snapshot.review.workspace.team.filter(p=>!taken.has(p.name)).map(p=>p.name);
  return {viewers:results,people,snapshot,revision:project.revision};
}

// Positions refer only to the server-built projection at the confirmed revision.
// Never accept client-supplied titles, profile values, files or tab definitions.
function included({review,meetings},selection,member){
  const people=review.workspace.team;
  if(typeof selection!=="string"||/[^01]/.test(selection)||
    selection.length!==people.length+review.rows.length+meetings.length)return;
  let i=0;
  const keep=()=>selection[i++]==="1";
  const team=people.filter(keep);
  if(!team.some(person=>person.name===member))return;
  const groups=[];
  const rows=review.rows.filter(keep).map(row=>{
    const name=review.groups[row.group];
    if(!groups.includes(name))groups.push(name);
    return {...row,group:groups.indexOf(name)};
  });
  return {review:{...review,workspace:{team,documents:[]},groups,rows},meetings:meetings.filter(keep)};
}

const fields=["action","id","email","revision","projectRevision","member","version","selection"];
export async function initiativeAccess(request,env,actor,config,project){
  if(!project||project.slug===config.slug||project.client!==config.client||actor.email!==env.WORKSPACE_OWNER||
    !await hasGrants(env.DB))return {status:403};
  if(request.method==="GET")return {data:await choices(env,config,project)};
  if(request.headers.get("origin")!==config.origin||request.headers.get("content-type")!=="application/json")return {status:403};
  const size=Number(request.headers.get("content-length"));
  if(!Number.isSafeInteger(size)||size<1||size>4096)return {status:413};
  const input=await request.json().catch(()=>null);
  if(!input||Object.keys(input).length!==fields.length||!fields.every(key=>Object.hasOwn(input,key))||
    !["grant","remove"].includes(input.action)||!Number.isSafeInteger(input.id)||!Number.isSafeInteger(input.revision)||
    typeof input.member!=="string"||typeof input.email!=="string")return {status:400};
  const {action,id,email,revision,projectRevision,member,version}=input;
  const {viewers,people,snapshot}=await choices(env,config,project);
  const viewer=viewers.find(v=>v.id===id&&v.email===email&&v.revision===revision);
  if(!viewer||projectRevision!==project.revision||version!==viewer.version)return {status:409};
  const allowed=` FROM viewer_access v JOIN projects primary_plan ON primary_plan.slug=v.project
    JOIN members a ON a.project=v.project JOIN projects p ON p.client=primary_plan.client
    JOIN members m ON m.project=p.slug AND m.email=a.email
    WHERE v.project=? AND v.id=? AND v.email=? AND v.revision=? AND primary_plan.active=1
      AND p.slug=? AND p.revision=? AND p.client=? AND p.active=1 AND a.email=?
      AND a.role='owner' AND a.enabled=1 AND m.role='owner' AND m.enabled=1`;
  const keys=[config.slug,id,email,revision,project.slug,projectRevision,config.client,actor.email];
  let statement;
  if(action==="grant"){
    if(version!==null||!people.includes(member))return {status:409};
    const approved=included(snapshot,input.selection,member);
    if(!approved)return {status:400};
    statement=env.DB.prepare(`INSERT INTO portal_initiative_access
      (project,viewer_id,email,member,snapshot,version,approved_by,approved_at)
      SELECT p.slug,v.id,v.email,?,?,?,?,?`+allowed+`
      AND NOT EXISTS (SELECT 1 FROM project_signin_links WHERE project=p.slug AND member=?)
      ON CONFLICT DO NOTHING RETURNING version`)
      .bind(member,JSON.stringify(approved),crypto.randomUUID(),actor.sub,new Date().toISOString(),...keys,member);
  }else{
    if(input.selection!==null||!version||member!==viewer.assigned)return {status:409};
    statement=env.DB.prepare(`DELETE FROM portal_initiative_access
      WHERE project=? AND viewer_id=? AND email=? AND member=? AND version=? AND EXISTS (SELECT 1`+allowed+") RETURNING version")
      .bind(project.slug,id,email,member,version,...keys);
  }
  return await statement.first()?{data:{changed:true}}:{status:409};
}
