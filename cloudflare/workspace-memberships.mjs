import {fileHost} from "./library-shares.mjs";
import {directoryOwner,validId} from "./workspace-clients.mjs";

const label=s=>typeof s==="string"&&s.length>0&&s.length<=120&&s===s.trim()&&!/[\u0000-\u001f\u007f]/.test(s);

// Only the operator can register an already verified portal. Paths are built
// here, never supplied by a browser or resolved from a client display name.
export function validWorkspace({host,slug,name,project,portfolio}){
  return typeof host==="string"&&/^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?\.learnrudi\.com$/.test(host)&&
    host!==fileHost&&host!=="rudi-projects.learnrudi.com"&&
    typeof slug==="string"&&/^[a-z0-9][-a-z0-9]{0,78}[a-z0-9]$/.test(slug)&&
    !["shared","projects","task-manager","cdn-cgi"].includes(slug)&&
    label(name)&&name.toLowerCase()!=="rudi"&&label(project)&&[0,1].includes(portfolio);
}

export async function memberships(env,actor){
  if(!directoryOwner(env,actor)||!env.ACCESS_ISSUER)return [];
  const {results}=await env.DB.prepare(
    "SELECT id,name,host,slug,project,portfolio FROM workspace_memberships WHERE issuer=? AND email=? AND enabled=1 AND role='owner' ORDER BY name COLLATE NOCASE,id"
  ).bind(env.ACCESS_ISSUER,actor.email).all();
  return results.filter(row=>validId(row.id)&&validWorkspace(row));
}

export const choices=rows=>rows.map(({id,name})=>({id,name}));

export function selectedWorkspace(rows,id){
  const selected=rows.find(row=>row.id===id);
  if(!selected)return;
  const {name,project,portfolio}=selected;
  return {workspaces:choices(rows),current:{name,project,portfolio:!!portfolio}};
}

export async function workspaceRoute(env,actor,id,action){
  const row=(await memberships(env,actor)).find(entry=>entry.id===id);
  if(!row)return;
  if(!action)return {home:true};
  const base="https://"+row.host+"/projects/";
  if(action==="project")return {href:base+row.slug};
  if(action==="portfolio"&&row.portfolio)return {href:base+"portfolio/gantt"};
}
