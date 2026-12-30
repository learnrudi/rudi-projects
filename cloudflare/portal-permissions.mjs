import {packGrant,presentation,unpackGrant,validPolicy} from "./initiative-policy.mjs";
import {changeSignin} from "./signin-links.mjs";
import {approveViewer,portalSharing} from "./portal-approvals.mjs";
import {portalTabs,viewerAreas as areas} from "./portal-profile.mjs";
export const available=review=>areas.filter(key=>portalTabs.includes(key)?review.tabs[key]==="view":
  review.tabs.tasks==="view"||review.tabs.gantt==="view");
function valid(tabs,allowed){
  return Array.isArray(tabs)&&tabs.length<=allowed.length&&new Set(tabs).size===tabs.length&&
    tabs.every(key=>allowed.includes(key));
}
export function selected(row,allowed){
  if(!row)return [];
  // Existing approved reviewers keep the reviewed set until individually configured.
  if(row.tabs===null)return allowed.filter(key=>portalTabs.includes(key));
  const tabs=unpackGrant(row.tabs).keys;
  return valid(tabs,allowed)?tabs:[];
}

export async function viewerGrant(db,review,project,email,previewId,bits,guest,subject){
  // Existing portals without the guest binding do not require a schema change.
  // With sharing enabled, a valid sign-in for the wrong route grants no tabs.
  const scope=guest===undefined?"":` AND ${guest?"":"NOT"} EXISTS
    (SELECT 1 FROM portal_approvals WHERE viewer_id=viewer_access.id)`;
  const row=subject?
    await db.prepare(`SELECT v.member,v.tabs,v.revision FROM viewer_access v
      JOIN portal_memberships m ON v.id=m.id AND v.email=m.email AND m.enabled=1
      WHERE v.project=? AND m.id=? AND m.email=? AND m.audience=?`)
      .bind(project,subject.id,subject.email,subject.audience).first():previewId===undefined?
    await db.prepare("SELECT member,tabs,revision FROM viewer_access WHERE project=? AND email=?"+scope).bind(project,email).first():
    await db.prepare("SELECT member,tabs,revision FROM viewer_access WHERE project=? AND id=?").bind(project,previewId).first();
  if(subject&&!row&&bits===undefined)return {tabs:[]};
  if((subject?subject.audience==="guest":guest)&&row?.tabs===null)return {tabs:[]};
  const allowed=available(review);
  if(previewId!==undefined){
    if(!row)return;
    if(bits?.length===portalTabs.length&&allowed.length===areas.length)
      return {tabs:portalTabs.filter((key,index)=>bits[index]==="1"),role:"viewer"};
    if(bits&&bits.length!==allowed.length)return;
    if(bits)return {tabs:allowed.filter((key,index)=>bits[index]==="1"),role:"viewer"};
  }
  return {...presentation(selected(row,allowed),row?.tabs??null),revision:row?.revision};
}

export async function permissions(request,env,actor,record,config){
  const {DB:db}=env;
  const {review,origin}=config;
  const allowed=available(review);
  if(request.method==="GET"){
    const {results}=await db.prepare(`SELECT v.id,v.email,l.member,l.link_id AS linkId,v.tabs,v.revision
      FROM viewer_access v
      ${config.organization?"JOIN portal_memberships a ON a.id=v.id AND a.email=v.email AND a.enabled=1":""}
      LEFT JOIN project_signin_links l ON l.project=v.project AND l.email=v.email
      WHERE v.project=? ORDER BY v.email`)
      .bind(record.slug).all();
    const viewers=results.map(row=>{
      const grant=presentation(selected(row,allowed),row.tabs);
      return grant.first?{...row,...grant}:{...row,tabs:grant.tabs};
    });
    return {data:{viewers,allowed,owner:actor.email,projectRevision:record.revision,sharing:portalSharing(env,config)}};
  }
  if(request.headers.get("origin")!==origin||request.headers.get("content-type")!=="application/json")return {status:403};
  const length=Number(request.headers.get("content-length"));
  if(!Number.isSafeInteger(length)||length<=0||length>4096)return {status:413};
  const input=await request.json().catch(()=>null);
  if(input?.action==="grantHuman")return approveViewer(env,actor,record,config,input,allowed);
  if(input?.action){
    const result=await changeSignin(db,actor,record,record.client,"viewer_access",input,{allowed,activity:true});
    return result.status===200?{data:result.data}:result;
  }
  if(!input||typeof input!=="object"||Object.keys(input).some(k=>!["id","revision","projectRevision","member","tabs","email","confirmHideAll","linkId","policy"].includes(k))||
    !Number.isSafeInteger(input.id)||!Number.isSafeInteger(input.revision)||
    typeof input.email!=="string"||(input.linkId!==null&&typeof input.linkId!=="string")||!valid(input.tabs,allowed)||(!input.tabs.length&&input.confirmHideAll!==true))return {status:400};
  if(input.policy!==undefined&&!validPolicy(input.policy,input.tabs))return {status:400};
  if(input.projectRevision!==record.revision)return {status:409};
  if(input.member!==null&&!JSON.parse(record.document).team.some(m=>m.type==="human"&&m.name===input.member))return {status:400};
  // The email stays fixed across profile renames. Recheck the writer and both
  // revisions in the same statement so another session cannot overwrite a change.
  // The legacy constraint needs a non-null placeholder for configured rows.
  const saved=await db.prepare(`UPDATE viewer_access SET member='',tabs=?,revision=revision+1,
      changed_by=?,changed_at=? WHERE project=? AND id=? AND email=? AND revision=? AND EXISTS (
      SELECT 1 FROM projects p JOIN members m ON m.project=p.slug
      LEFT JOIN project_signin_links l ON l.project=p.slug AND l.email=viewer_access.email
      WHERE l.member IS ? AND l.link_id IS ? AND p.slug=viewer_access.project AND p.client=? AND p.active=1 AND p.revision=?
        AND m.email=? AND m.role='owner' AND m.enabled=1) RETURNING revision`)
    .bind(packGrant(input),actor.sub,new Date().toISOString(),record.slug,input.id,input.email,
      input.revision,input.member,input.linkId,record.client,record.revision,actor.email).first();
  return saved?{data:saved}:{status:409};
}
