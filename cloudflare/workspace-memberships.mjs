import {fileHost} from "./library-shares.mjs";
import {directoryOwner,validId} from "./workspace-clients.mjs";

const label=s=>typeof s==="string"&&s.length>0&&s.length<=120&&s===s.trim()&&!/[\u0000-\u001f\u007f]/.test(s);

// Only the operator can register an already verified portal. Paths are built
// here, never supplied by a browser or resolved from a client display name.
function validDestination({host,slug,name,portfolio}){
  return typeof host==="string"&&/^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?\.learnrudi\.com$/.test(host)&&
    host!==fileHost&&host!=="workspace.learnrudi.com"&&host!=="rudi-projects.learnrudi.com"&&
    typeof slug==="string"&&/^[a-z0-9][-a-z0-9]{0,78}[a-z0-9]$/.test(slug)&&
    !["shared","projects","task-manager","cdn-cgi"].includes(slug)&&
    label(name)&&name.toLowerCase()!=="rudi"&&[0,1].includes(portfolio);
}

export function validWorkspace(row){
  return validDestination(row)&&(row.project===undefined||label(row.project));
}

async function registrations(env,actor){
  if(!directoryOwner(env,actor)||!env.ACCESS_ISSUER)return [];
  const {results}=await env.DB.prepare(
    "SELECT id,name,host,slug,portfolio FROM workspace_memberships WHERE issuer=? AND email=? AND enabled=1 AND role='owner' ORDER BY name COLLATE NOCASE,id"
  ).bind(env.ACCESS_ISSUER,actor.email).all();
  // A web shortcut must never send someone back to the private RUDI host.
  return results.filter(row=>validId(row.id)&&row.host!=="rudi.learnrudi.com"&&validDestination(row));
}

// Only organization names and opaque membership IDs leave the directory.
export async function memberships(env,actor){
  return (await registrations(env,actor)).map(({id,name})=>({id,name}));
}

export async function workspaceRoute(env,actor,id,action){
  const row=(await registrations(env,actor)).find(entry=>entry.id===id);
  if(!row)return;
  // Older bookmarks use /project or /portfolio. The portal checks access
  // and resolves all project identities, including the primary editor.
  const base="https://"+row.host+"/projects/";
  if(action==="portfolio")return base+"portfolio/gantt";
  return base+"workspace/"+(action==="project"?"project":"home");
}
