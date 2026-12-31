import {bounds} from "../src/display.mjs";
import {applyChoices,availableFiles,approvedFiles,savedGrant} from "./portal-grant-fields.mjs";

// Freeze only the fields the owner reviewed. Subsequent edits may move existing
// work or update its status, but cannot publish a new person, label, task or file.
function projection(config,plan){
  const [first,last]=bounds(plan);
  const rows=[],groups=[],meetings=[];
  for(const {id,name,group,kind} of plan.tasks.filter(t=>!t.retired)){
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

async function hasGrants(db,config){
  if(config.organization)return true;
  return !!await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='portal_initiative_access'").first();
}

// These predicates apply to both the dashboard and every direct initiative URL.
// Bind grants to the enrolled organization and account, independently of
// any primary grant. Unmigrated portals retain the original sign-in rules.
const grantTable=config=>config.organization?"portal_member_grants":"portal_initiative_access";
function joined(config){
  const source=config.organization?"portal_memberships":"viewer_access";
  const scope=config.organization?"v.client=p.client AND v.enabled=1 AND v.audience<>'owner' AND p.slug<>?":"v.project=? AND p.slug<>v.project";
  return ` FROM ${grantTable(config)} g
  JOIN ${source} v ON v.id=g.viewer_id AND v.email=g.email
  JOIN projects p ON p.slug=g.project
  JOIN members m ON m.project=p.slug AND m.enabled=1 AND m.role='owner'
  WHERE ${scope} AND p.active=1 AND p.client=? AND m.email=?
  AND EXISTS (SELECT 1 FROM json_each(p.document,'$.team') h
    WHERE h.value->>'$.type'='human' AND h.value->>'$.name'=g.member)
  AND NOT EXISTS (SELECT 1 FROM project_signin_links l WHERE l.project=p.slug AND l.member=g.member)`;
}

export async function ownerGrants(db,config,email){
  if(!await hasGrants(db,config))return [];
  const {results}=await db.prepare("SELECT g.project,g.member,v.email,g.snapshot"+joined(config))
    .bind(config.slug,config.client,email).all();
  return results.map(({snapshot,...g})=>({...g,...savedGrant(JSON.parse(snapshot))}));
}

export async function sharedInitiatives(env,config,email,guest,slug=null,preview){
  if(!await hasGrants(env.DB,config))return [];
  const scope=guest===undefined?"":config.organization?(guest?" AND v.audience='guest'":" AND v.audience='viewer'"):` AND ${guest?"":"NOT"} EXISTS
    (SELECT 1 FROM portal_approvals a WHERE a.viewer_id=v.id) `+(guest?"AND v.tabs IS NOT NULL":"");
  const {results}=await env.DB.prepare(`SELECT g.member,g.snapshot,g.version,p.revision,p.slug,p.document,p.edited_at`+joined(config)+
    " AND v.email=? AND (? IS NULL OR p.slug=?)"+scope+" ORDER BY p.slug")
    .bind(config.slug,config.client,env.WORKSPACE_OWNER,email,slug,slug).all();
  return results.map(record=>{
    const saved=JSON.parse(record.snapshot);
    const {review,meetings}=saved;
    const grant=savedGrant(saved);
    const {tabs}=grant;
    const files=tabs.includes("library")?approvedFiles(saved,availableFiles(record.document)):[];
    const prefix=preview?"/projects/workspace/viewers/"+preview:(guest?"/shared":"/workspace")+"/initiatives";
    review.workspace.documents=files.map(({id,title})=>({title,url:config.origin+prefix+"/"+record.slug+"/library/"+id+".pdf"}));
    review.workspace.textDownloads=false;
    review.workspace.branding=config.review.workspace.branding;
    const profile={slug:record.slug,page:config.page,review,meetings,scopedFiles:true,
      home:config.organization&&config.slug!=="workspace"?(guest?"/shared/":"/workspace/"):
        guest?"/shared/"+config.slug+"/workspace":"/"+config.slug+"/workspace"};
    return {record,profile,tabs,files,grant};
  }).filter(item=>item.tabs.length);
}

async function choices(env,config,project){
  const source=config.organization?`portal_memberships v LEFT JOIN project_signin_links l ON l.project=? AND l.email=v.email`:
    "viewer_access v LEFT JOIN project_signin_links l ON l.project=v.project AND l.email=v.email";
  const keys=config.organization?[config.slug,project.slug,config.client]:[project.slug,config.slug];
  const condition=config.organization?"v.client=? AND v.audience<>'owner' AND v.enabled=1":"v.project=?";
  const {results}=await env.DB.prepare(`SELECT v.id,v.email,v.revision,l.member,
      g.member AS assigned,g.version,g.snapshot
    FROM ${source}
    LEFT JOIN ${grantTable(config)} g ON g.project=? AND g.viewer_id=v.id AND g.email=v.email
    WHERE ${condition} AND v.email NOT IN (?,?) ORDER BY v.email`)
    .bind(...keys,env.WORKSPACE_OWNER,env.WEB_OWNER_ALTERNATE||"").all();
  const snapshot=projection(config,JSON.parse(project.document));
  const {results:linked}=await env.DB.prepare("SELECT member FROM project_signin_links WHERE project=?").bind(project.slug).all();
  const taken=new Set([...linked.map(v=>v.member),...results.map(v=>v.assigned)]);
  const people=snapshot.review.workspace.team.filter(p=>!taken.has(p.name)).map(p=>p.name);
  const files=availableFiles(project.document);
  const viewers=results.map(({snapshot:raw,...viewer})=>{
    const saved=raw?JSON.parse(raw):snapshot;
    return {...viewer,...savedGrant(saved),files:approvedFiles(saved,files).map(f=>f.id)};
  });
  return {viewers,people,snapshot,revision:project.revision,files:files.map(({id,title})=>({id,title}))};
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
    !await hasGrants(env.DB,config))return {status:403};
  if(request.method==="GET")return {data:await choices(env,config,project)};
  if(request.headers.get("origin")!==config.origin||request.headers.get("content-type")!=="application/json")return {status:403};
  const size=Number(request.headers.get("content-length"));
  if(!Number.isSafeInteger(size)||size<1||size>4096)return {status:413};
  const input=await request.json().catch(()=>null);
  const edit=input?.action==="update"||input?.action==="grant"&&Object.hasOwn(input,"tabs");
  const expected=edit?[...fields,"tabs","files",...(Object.hasOwn(input,"policy")?["policy"]:[])]:fields;
  if(!input||Object.keys(input).length!==expected.length||!expected.every(key=>Object.hasOwn(input,key))||
    !["grant","remove","update"].includes(input.action)||!Number.isSafeInteger(input.id)||!Number.isSafeInteger(input.revision)||
    typeof input.member!=="string"||typeof input.email!=="string")return {status:400};
  const {action,id,email,revision,projectRevision,member,version}=input;
  const {viewers,people,snapshot}=await choices(env,config,project);
  const viewer=viewers.find(v=>v.id===id&&v.email===email&&v.revision===revision);
  if(!viewer||projectRevision!==project.revision||version!==viewer.version)return {status:409};
  const table=grantTable(config);
  const allowed=config.organization?` FROM portal_memberships v JOIN projects p ON p.client=v.client
    JOIN members m ON m.project=p.slug JOIN portal_memberships a ON a.client=v.client AND a.email=m.email
    WHERE v.client=? AND v.id=? AND v.email=? AND v.revision=? AND v.enabled=1 AND v.audience<>'owner'
      AND p.slug=? AND p.revision=? AND p.client=? AND p.active=1 AND a.email=?
      AND a.audience='owner' AND a.enabled=1 AND m.role='owner' AND m.enabled=1`:` FROM viewer_access v JOIN projects primary_plan ON primary_plan.slug=v.project
    JOIN members a ON a.project=v.project JOIN projects p ON p.client=primary_plan.client
    JOIN members m ON m.project=p.slug AND m.email=a.email
    WHERE v.project=? AND v.id=? AND v.email=? AND v.revision=? AND primary_plan.active=1
      AND p.slug=? AND p.revision=? AND p.client=? AND p.active=1 AND a.email=?
      AND a.role='owner' AND a.enabled=1 AND m.role='owner' AND m.enabled=1`;
  const keys=[config.organization?config.client:config.slug,id,email,revision,project.slug,projectRevision,config.client,actor.email];
  let statement;
  if(action==="grant"){
    if(version!==null||!people.includes(member))return {status:409};
    const approved=included(snapshot,input.selection,member);
    if(!approved||edit&&!applyChoices(approved,input,project.document))return {status:400};
    statement=env.DB.prepare(`INSERT INTO ${table}
      (project,viewer_id,email,member,snapshot,version,approved_by,approved_at)
      SELECT p.slug,v.id,v.email,?,?,?,?,?`+allowed+`
      AND NOT EXISTS (SELECT 1 FROM project_signin_links WHERE project=p.slug AND member=?)
      ON CONFLICT DO NOTHING RETURNING version`)
      .bind(member,JSON.stringify(approved),crypto.randomUUID(),actor.sub,new Date().toISOString(),...keys,member);
  }else{
    if(input.selection!==null||!version||member!==viewer.assigned)return {status:409};
    if(action==="update"){
      const row=await env.DB.prepare(`SELECT snapshot FROM ${table} WHERE project=? AND viewer_id=? AND version=?`)
        .bind(project.slug,id,version).first();
      if(!row||!snapshot.review.workspace.team.some(p=>p.name===member))return {status:409};
      // Preserve every previously reviewed field, even if the plan changed since approval.
      const saved=JSON.parse(row.snapshot);
      if(!applyChoices(saved,input,project.document))return {status:400};
      const update=env.DB.prepare(`UPDATE ${table} SET snapshot=?,version=?,approved_by=?,approved_at=?
        WHERE project=? AND viewer_id=? AND email=? AND member=? AND version=?
        AND NOT EXISTS (SELECT 1 FROM project_signin_links WHERE project=? AND member=?)
        AND EXISTS (SELECT 1`+allowed+") RETURNING version")
        .bind(JSON.stringify(saved),crypto.randomUUID(),actor.sub,new Date().toISOString(),
          project.slug,id,email,member,version,project.slug,member,...keys);
      return await update.first()?{data:{changed:true}}:{status:409};
    }
    statement=env.DB.prepare(`DELETE FROM ${table}
      WHERE project=? AND viewer_id=? AND email=? AND member=? AND version=? AND EXISTS (SELECT 1`+allowed+") RETURNING version")
      .bind(project.slug,id,email,member,version,...keys);
  }
  return await statement.first()?{data:{changed:true}}:{status:409};
}
