import {assignable,attributes,packGrant,presentation,validPolicy} from "./initiative-policy.mjs";
import {memberDocument,memberSeries} from "./member-tasks.mjs";
import {available,selected} from "./portal-permissions.mjs";
import {savedGrant} from "./portal-grant-fields.mjs";
import {managedPlan} from "./managed-plan.mjs";
import {encodePlan,hasTaskPlanning} from "../src/plan.mjs";
import {recordSave} from "./activity.mjs";
import {hydrate,decompose,maxBody,storeFiles} from "./storage.mjs";
import {reviewedData} from "./portal-view.mjs";

const table=config=>config.organization?"portal_member_grants":"portal_initiative_access";
// Recheck the exact grant and enabled account in the mutation itself. A plan
// revision alone cannot detect demotion or removal on a different device.
function writer(env,config,actor,record,grant){
  const extra=!!record.version;
  const source=extra?table(config):"viewer_access";
  const id=extra?"g.viewer_id":"g.id";
  const revision=extra?"g.version":"g.revision";
  const member=config.organization?
    "JOIN portal_memberships a ON a.id="+id+" AND a.email=g.email AND a.client=p.client AND a.enabled=1 AND a.audience<>'owner'":
    extra?"JOIN viewer_access a ON a.id=g.viewer_id AND a.email=g.email AND a.project=?":"";
  const args=extra&&!config.organization?[config.slug]:[];
  const sql=`EXISTS (SELECT 1 FROM ${source} g JOIN projects p ON p.slug=g.project
    JOIN members o ON o.project=p.slug AND o.enabled=1 AND o.role='owner' ${member}
    WHERE p.client=? AND p.slug=? AND p.revision=? AND p.active=1 AND o.email=? AND g.email=? AND ${revision}=?)`;
  return {sql,args:[...args,config.client,record.slug,record.revision,env.WORKSPACE_OWNER,actor.email,record.version??grant.revision]};
}

async function targets(db,config,record){
  const extra=!!record.version;
  const id=extra?"g.viewer_id":"g.id";
  const member=config.organization?
    "JOIN portal_memberships a ON a.id="+id+" AND a.email=g.email AND a.enabled=1 AND a.audience<>'owner' AND a.client=?":
    extra?"JOIN viewer_access a ON a.id=g.viewer_id AND a.email=g.email AND a.project=?":"";
  const args=config.organization?[config.client]:extra?[config.slug]:[];
  const fields=extra?"g.member,g.snapshot,g.version AS revision":"l.member,l.link_id AS linkId,g.tabs,g.revision";
  const source=extra?table(config):"viewer_access";
  const {results}=await db.prepare(`SELECT ${id} AS id,g.email,${fields} FROM ${source} g ${member}
    LEFT JOIN project_signin_links l ON l.project=g.project AND l.email=g.email WHERE g.project=? ORDER BY g.email`)
    .bind(...args,record.slug).all();
  return results.map(({snapshot,...row})=>{
    if(snapshot)return {...row,snapshot,...savedGrant(JSON.parse(snapshot))};
    return {...row,...presentation(selected(row,available(config.review)),row.tabs)};
  });
}

async function delegate(request,env,actor,config,record,grant,input,guard){
  const {tabs:allowed}=grant;
  if(grant.role!=="manager"||!allowed.includes("team"))return {status:403};
  const rows=(await targets(env.DB,config,record)).filter(row=>assignable(row,allowed,actor));
  if(request.method==="GET"){
    const viewers=rows.map(({snapshot,...row})=>row);
    return {data:{viewers,allowed,managed:true,projectRevision:record.revision}};
  }
  const {id,email,member,revision,projectRevision,tabs,policy}=input;
  if(input.action||!Array.isArray(tabs)||tabs.some(key=>!allowed.includes(key))||new Set(tabs).size!==tabs.length||
    !validPolicy(policy,tabs)||policy.role==="manager"||!tabs.length&&input.confirmHideAll!==true)return {status:403};
  const target=rows.find(row=>row.id===id&&row.email===email&&row.member===member&&row.revision===revision);
  if(!target||projectRevision!==record.revision)return {status:409};
  const keys=[actor.sub,new Date().toISOString(),record.slug,id,email,revision];
  let statement;
  if(record.version){
    const saved=JSON.parse(target.snapshot);
    for(const key of [...Object.keys(saved.review.tabs),...tabs])saved.review.tabs[key]=tabs.includes(key)?"view":"hidden";
    if(!tabs.includes("library"))saved.files=[];
    saved.policy=policy;
    saved.order=tabs;
    statement=env.DB.prepare(`UPDATE ${table(config)} SET snapshot=?,version=?,approved_by=?,approved_at=?
      WHERE project=? AND viewer_id=? AND email=? AND version=? AND ${guard.sql} RETURNING version`)
      .bind(JSON.stringify(saved),crypto.randomUUID(),...keys,...guard.args);
  }else{
    statement=env.DB.prepare(`UPDATE viewer_access SET member='',tabs=?,revision=revision+1,changed_by=?,changed_at=?
      WHERE project=? AND id=? AND email=? AND revision=? AND ${guard.sql} RETURNING revision`)
      .bind(packGrant(input),...keys,...guard.args);
  }
  return await statement.first()?{data:{changed:true}}:{status:409};
}

// A contributor only ever sees the approved projection. Match a reviewed ID
// and update its dates and status in place without republishing titles or files.
async function contribution(record,grant,profile,input){
  const {id,status,start,end}=input;
  if(Object.keys(input).some(key=>!["id","revision","start","end","status"].includes(key))||
    !grant.tabs.some(key=>["gantt","tasks","board"].includes(key)))return;
  const visible=reviewedData(profile,record,false,grant.tabs);
  const row=visible.rows.find(row=>row.id===id);
  if(!row||![start,end,status].every(x=>typeof x==="string"))return;
  const plan=JSON.parse(record.document);
  const task=plan.tasks.find(task=>task.id===id);
  if(row.start!==start)task.start=start;
  Object.assign(task,{end,status});
  return decompose(plan,record.slug,plan.type??"project",false,true);
}

export async function delegatedPage(request,env,actor,config,profile,record,grant,dest){
  const preview=!!dest.private;
  const manage=dest.page==="delegate";
  if(request.method==="GET"&&!manage){
    if(grant?.role!=="manager")return;
    const plan=await hydrate(env.FILES,record.slug,memberDocument(record.document,grant.tabs));
    const attrs=attributes(grant,preview)+memberSeries(record.document,plan)+
      (preview?' data-preview="Saved"':grant.tabs.includes("team")?' data-permissions="managed"':"");
    const home=dest.guest?"/shared/":"/workspace/";
    const options=JSON.stringify({projects:[],links:{home}});
    const html=config.editor.replace(/data-project-role="owner"[^>]*>/,()=>
      'data-project-role="'+(preview?"viewer":"manager")+'"'+attrs+'>')
      .replace("<!-- PORTAL PROJECTS -->",()=>preview?"":'<script type="application/json" id="portalProjects">'+options+'</script>')
      .replace('id="baseline">null</script>',()=> 'id="baseline">'+encodePlan(plan,record.revision)+'</script>');
    return {html};
  }
  if(preview||!["manager","contributor"].includes(grant.role))return {status:manage?403:405};
  const guard=writer(env,config,actor,record,grant);
  let input;
  if(request.method==="POST"){
    if(request.headers.get("origin")!==config.origin||request.headers.get("content-type")!=="application/json")return {status:403};
    const length=Number(request.headers.get("content-length"));
    if(!Number.isSafeInteger(length)||length<=0||length>(manage||grant.role==="contributor"?4096:maxBody))return {status:413};
    input=await request.json().catch(()=>null);
    if(!input||typeof input!=="object")return {status:400};
  }
  if(manage)return delegate(request,env,actor,config,record,grant,input,guard);
  if(input.revision!==record.revision)return {status:409};
  if(grant.role==="manager"&&input.supportsTaskPlanning!==true&&hasTaskPlanning(JSON.parse(record.document)))return {status:409};
  let next;
  try{
    if(grant.role==="contributor")next=await contribution(record,grant,profile,input);
    else next=await managedPlan(record,grant.tabs,await decompose(input.plan,record.slug));
  }catch{return {status:400}}
  if(!next)return {status:403};
  await storeFiles(env.FILES,next.files);
  const revision=crypto.randomUUID();
  const update=env.DB.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
    WHERE slug=? AND client=? AND active=1 AND revision=? AND ${guard.sql} RETURNING revision`)
    .bind(next.document,revision,actor.sub,new Date().toISOString(),record.slug,config.client,record.revision,...guard.args);
  const saved=await recordSave(env.DB,update,{...record,role:grant.role},next.document,revision);
  return saved?.revision===revision?{data:{revision}}:{status:409};
}
