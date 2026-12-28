import {workflowTool} from "../../src/workflow-tools.mjs";
import {operationRequest} from "../operation-store.mjs";
import {whileAvailable} from "../recovery-gate.mjs";
import {validWorkspace} from "../workspace-memberships.mjs";
import {decodeProfile,profileKey} from "../portal-profile.mjs";
import {ownerStore,projectResult} from "./owner-store.mjs";
import {identityStatus,principal} from "./owner-identity.mjs";

const base={id:"rudi",name:"RUDI",readOnly:false};
const denied={error:"Organization or initiative unavailable. Check workspace_organizations and select again."};
const required={error:"Pass the exact organization ID from workspace_organizations on every call."};
const root="SELECT 1 FROM projects a JOIN members g ON g.project=a.slug WHERE a.slug=? AND a.client=? AND a.active=1 AND g.email=? AND g.enabled=1 AND g.role='owner'";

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
  return p;
}

async function readPortal(env,p,key,args){
  const object=await env.PORTAL_FILES.get(profileKey(p.digest));
  if(!object||object.size>1800000)return denied;
  const profile=await decodeProfile(await object.arrayBuffer(),p.digest);
  if(profile.client!==p.client||profile.slug!==p.slug||profile.host!==p.host)return denied;
  const db=env.PORTAL_DB.withSession("first-primary");
  const anchor=[p.slug,p.client,p.owner];
  if(!await db.prepare(root).bind(...anchor).first())return denied;
  const context={organization:p.id,workspace:p.name,synthetic:false,scope:"Active owner initiatives",readOnly:true,writes:[]};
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
  const row=await db.prepare("SELECT i.plan_uuid AS id,p.revision,m.role,s.member AS linkedMember,p.document"+
    scope+" AND i.plan_uuid=?").bind(...values,args.id).first();
  return row?projectResult(row,key,args):denied;
}

export function organizationRouter(env,user,actor){
  const store=ownerStore(env,actor);
  const multiple=Boolean(env.MCP_PORTAL||env.PORTAL_DB||env.PORTAL_FILES);
  const directory=async()=>{
    const p=await registered(env,actor.email);
    return {organizations:p?[base,{id:p.id,name:p.name,readOnly:true}]:[base],explicitSelection:multiple};
  };
  async function route(key,{organization,...args},write=false){
    if(key==="workspace_organizations")return directory();
    if(!organization&&multiple){
      if(key!=="workspace_context")return required;
      return {...await directory(),organization:null,synthetic:false,readOnly:true,writes:[]};
    }
    if(workflowTool(key)){
      if(organization!==base.id)return denied;
      return {...await operationRequest(env,actor,key,args),organization:base.id};
    }
    if(!organization||organization===base.id){
      const result=await (write?store.write:store.read)(key,args);
      return {...result,organization:base.id};
    }
    if(write)return {error:"Only RUDI allows owner MCP changes. No save was attempted."};
    const p=await registered(env,actor.email);
    if(!p||p.id!==organization)return denied;
    const result=await whileAvailable({FILES:env.PORTAL_FILES},()=>readPortal(env,p,key,args));
    if(!await registered(env,actor.email))return denied;
    return {...result,organization};
  }
  return async(key,args,write)=>{
    const result=await route(key,args,write);
    if(actor.proof&&(await principal(env,user))?.proof?.attempt!==actor.proof.attempt)return denied;
    if(key==="workspace_context"&&!result.error)return {...result,identity:await identityStatus(env,actor)};
    return result;
  };
}
