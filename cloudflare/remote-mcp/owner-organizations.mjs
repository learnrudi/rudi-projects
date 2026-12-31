import {logActivity,activityList} from "../agent-store.mjs";
import {campaignDestination} from "./outreach-store.mjs";
import {nativeContent} from "./owner-content.mjs";
import {libraryFileLimit,libraryLimit} from "../../src/plan.mjs";
import {workforceTools} from "./workforce-management.mjs";
import {management} from "./workforce-catalog.mjs";
import {mergeProfiles} from "./profile-merge.mjs";
import {unitChange} from "./unit-changes.mjs";
import {workforce} from "./workforce.mjs";
import {workflowTool} from "../../src/workflow-tools.mjs";
import {operationRequest} from "../operation-store.mjs";
import {writerPin,portalWrites,writePortal,root} from "./portal-writer.mjs";
import {initiativeStatus,lifecycleColumn} from "../initiative-status.mjs";
import {servingEpoch,whileAvailable} from "../recovery-gate.mjs";
import {validWorkspace} from "../workspace-memberships.mjs";
import {decodeProfile,profileKey} from "../portal-profile.mjs";
import {ownerStore,projectResult} from "./owner-store.mjs";
import {identityStatus,principal} from "./owner-identity.mjs";

const base={id:"rudi",name:"RUDI",readOnly:false};
const denied={error:"Organization or initiative unavailable. Check workspace_organizations and select again."};
const required={error:"Pass the exact organization ID from workspace_organizations on every call."};

// This directory is for navigation only. The deployment pins one separately
// reviewed destination. Never turn an argument or a directory URL into a binding.
async function registered(env,email){
  if(!env.MCP_PORTAL||!env.PORTAL_DB||!env.PORTAL_FILES)return;
  const p=JSON.parse(env.MCP_PORTAL);
  if(!/^[a-f0-9-]{36}$/.test(p.id)||!/^[-a-z0-9]+$/.test(p.client)||["rudi","rudi-online"].includes(p.client)||
     !/^[a-f0-9]{64}$/.test(p.digest)||p.owner!==email||p.issuer!==env.ACCESS_ISSUER)return;
  const row=await env.DB.withSession("first-primary").prepare(
    "SELECT id,name,host,slug,portfolio FROM workspace_memberships WHERE id=? AND issuer=? AND email=? AND enabled=1 AND role='owner'")
    .bind(p.id,p.issuer,email).first();
  if(!row||!validWorkspace(row)||row.host!==p.host||row.slug!==p.slug||row.name!==p.name)return;
  p.writer=false;
  if(env.MCP_PORTAL_WRITER){
    if(!env.MCP_GENERATION||!env.MCP_AUD||env.MCP_PORTAL_WRITER!==await writerPin(env))return;
    p.writer=true;
  }
  return p;
}

async function portalRequest(env,p,key,args,actor,authorize){
  const object=await env.PORTAL_FILES.get(profileKey(p.digest));
  if(!object||object.size>1800000)return denied;
  const profile=await decodeProfile(await object.arrayBuffer(),p.digest);
  if(profile.client!==p.client||profile.slug!==p.slug||profile.host!==p.host)return denied;
  const db=env.PORTAL_DB.withSession("first-primary");
  const anchor=[p.slug,p.client,p.owner];
  if(!await db.prepare(root).bind(...anchor).first())return denied;
  if(authorize)return writePortal({db,p,profile,files:env.PORTAL_FILES,subject:actor.sub,authorize},key,args);
  const context={organization:p.id,workspace:p.name,synthetic:false,scope:"Active owner initiatives",
    readOnly:!p.writer,writes:p.writer?portalWrites:[],
    ...(p.writer?{creation:"Private projects only",library:{maxFileBytes:libraryFileLimit,maxTotalBytes:libraryLimit}}:{})};
  if(key==="workspace_context")return context;
  const scope=` FROM projects p JOIN plan_ids i ON i.project=p.slug
    JOIN members m ON m.project=p.slug AND m.email=? AND m.enabled=1 AND m.role='owner'
    LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email
    WHERE p.active=1 AND p.client=? AND EXISTS (${root})`;
  const values=[p.owner,p.client,...anchor];
  if(key==="projects_list"){
    if(args.status)return {error:"Initiative status filters are available in RUDI only."};
    const {limit=10,offset=0}=args;
    const {results}=await db.prepare(`SELECT i.plan_uuid AS id,p.revision,p.document->>'$.name' AS name,
      p.document->>'$.month' AS month,p.document->>'$.type' AS type`+scope+
      " ORDER BY p.edited_at DESC,i.plan_id LIMIT ? OFFSET ?").bind(...values,limit+1,offset).all();
    const items=results.slice(0,limit).map(row=>({...row,type:row.type==="role"?"operation":row.type??"project"}));
    return {items,nextOffset:results.length>limit?offset+limit:null};
  }
  const lifecycle=p.writer&&key==="projects_read"?","+lifecycleColumn:"";
  const row=await db.prepare("SELECT i.plan_uuid AS id,p.revision,m.role,s.member AS linkedMember,p.document"+lifecycle+
    scope+" AND i.plan_uuid=?").bind(...values,args.id).first();
  if(!row)return denied;
  const result=projectResult(row,key,args);
  if(p.writer&&key==="projects_read"&&!result.error){
    const plan=JSON.parse(row.document),tasks=plan.tasks.filter(t=>!t.retired);
    result.status=initiativeStatus({total:tasks.length,done:tasks.filter(t=>t.status==="Done").length},row.lifecycle,plan.type);
    result.writable=true;
  }
  return result;
}

// Directory and alternate proof live outside the portal database. Recheck
// both and the recovery epochs immediately before each storage operation.
async function portalGuard(env,p,user,actor){
  const original=await servingEpoch(env.FILES);
  const portal=await servingEpoch(env.PORTAL_FILES);
  return async()=>{
    if(await servingEpoch(env.FILES)!==original||await servingEpoch(env.PORTAL_FILES)!==portal)return false;
    const current=await registered(env,actor.email);
    if(!current?.writer||current.id!==p.id)return false;
    const active=await principal(env,user);
    return active?.email===actor.email&&active.proof?.attempt===actor.proof?.attempt;
  };
}

async function authorized(target,identity,key,args,write){
  if(key.startsWith("workforce_"))return workforce(target,identity,key,args);
  if(workflowTool(key))return operationRequest(target,identity,key,args);
  const store=ownerStore(target,identity);
  return (write?store.write:store.read)(key,args);
}

export function organizationRouter(env,user,actor,extra=[]){
  const campaign=campaignDestination(env,user,actor,extra);
  const multiple=Boolean(env.MCP_OUTREACH||env.MCP_OUTREACH_WRITER||extra.length||env.MCP_PORTAL_WRITER||env.MCP_PORTAL||env.PORTAL_DB||env.PORTAL_FILES);
  const directory=async()=>{
    const p=actor&&await registered(env,actor.email);
    const organizations=actor?[base]:[];
    if(p)organizations.push({id:p.id,name:p.name,readOnly:!p.writer});
    if(campaign)organizations.push(campaign.info);
    return {organizations:[...organizations,...extra.map(d=>d.info)],explicitSelection:multiple};
  };
  async function route(key,{organization,...args},write=false){
    if(key==="workspace_organizations")return directory();
    if(!organization&&multiple){
      if(key!=="workspace_context")return required;
      return {...await directory(),organization:null,synthetic:false,readOnly:true,writes:[]};
    }
    if((args.sectionEdits||key==="initiatives_propose_version")&&(organization!=="rudi"||env.ORGANIZATION))return denied;
    if(args.expectedVersion!==undefined&&organization&&organization!=="rudi")return denied;
    if(key==="log_activity"||key==="activity_list"){
      if(!actor||organization!==base.id||env.ORGANIZATION||actor.email!==env.MCP_OWNER)return denied;
      const action=write?logActivity:activityList;
      return {...await action(env.DB.withSession("first-primary"),actor,args),organization};
    }
    if(args.activityOutcome!==undefined&&(!actor||organization!==base.id||env.ORGANIZATION))return denied;
    if(campaign&&organization===campaign.info.id)return campaign.run(key,args);
    if(nativeContent(key,args)&&(organization!=="rudi"||!actor||env.ORGANIZATION))return denied;
    if(key==="documents_save"&&organization==="rudi"&&
      (!args.document||Object.keys(args).some(k=>!["id","revision","requestId","preview","document"].includes(k))))return denied;
    if(key==="teams_member_save"&&args.profileId&&args.previous!==undefined&&organization!==base.id)return denied;
    if(workforceTools.includes(key)){
      if(!actor||organization!==base.id||env.ORGANIZATION)return denied;
      return {...await management(env,actor,key,args),organization};
    }
    if(key==="directory_merge_preview"||key==="directory_merge_apply"){
      if(!actor||organization!==base.id||env.ORGANIZATION)return denied;
      return {...await mergeProfiles(env,actor,key,args),organization};
    }
    if(key==="directory_list"&&organization!==base.id&&(args.skill||args.connector||args.includeArchived!==undefined))return denied;
    if(key==="business_units_apply"||key==="business_units_preview"){
      if(!actor||organization!==base.id)return denied;
      return {...await unitChange(env,actor,key,args),organization};
    }
    if(key==="business_units_list"&&args.archived&&organization!==base.id)return denied;
    // Keep the extended task contract on the native owner path. Portal and
    // separately enrolled stores retain their existing capability boundaries.
    if(organization&&organization!==base.id&&(
      ["tasks_prerequisite","tasks_prerequisites","initiatives_section"].includes(key)||args.detail||args.retired||
      args.task&&(args.task.id!==undefined&&args.task.parentId!==undefined||
        ["kind","lead","sources","completedOn","review","priority","retiredBy","retireReason","replacementId","restore"].some(k=>Object.hasOwn(args.task,k)))))return denied;
    const selected=extra.find(d=>d.info.id===organization);
    if(selected){
      const result=await selected.run((target,identity)=>authorized(target,identity,key,args,write));
      return {...result,organization,...(key==="workspace_context"?{workspace:selected.info.name}:{})};
    }
    if(!actor)return denied;
    if(!organization||organization===base.id)
      return {...await authorized(env,actor,key,args,write),organization:base.id};
    if(workflowTool(key)||key.startsWith("workforce_")||["directory_list","business_units_list"].includes(key))return denied;
    const p=await registered(env,actor.email);
    if(!p||p.id!==organization)return denied;
    if(write&&(!p.writer||!portalWrites.includes(key)))return denied;
    const authorize=write?await portalGuard(env,p,user,actor):undefined;
    const result=await whileAvailable({FILES:env.PORTAL_FILES},()=>portalRequest(env,p,key,args,actor,authorize));
    if(!await registered(env,actor.email))return denied;
    return {...result,organization};
  }
  return async(key,args,write)=>{
    const result=await route(key,args,write);
    if(actor?.proof&&(await principal(env,user))?.proof?.attempt!==actor.proof.attempt)return denied;
    if(actor&&key==="workspace_context"&&!result.error&&!extra.some(d=>d.info.id===args.organization))return {...result,identity:await identityStatus(env,actor)};
    return result;
  };
}
