import {pilot} from "./account.mjs";
import {exclusive,journal,registeredClients} from "./journal.mjs";
import {selectPortal} from "./portal-guests.mjs";
import {portalSite} from "./portal-store.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {prepareReviewed} from "./reviewed-release.mjs";
import {currentBase} from "./publish.mjs";
import {verifyPilot} from "./verify.mjs";
import {workspaceAccess} from "./workspace-deploy.mjs";
import {validWorkspace} from "./workspace-memberships.mjs";
import {privateWorkspaceHost} from "./workspace-address.mjs";

const validPortal=entry=>entry.host!==privateWorkspaceHost&&validWorkspace(entry);

// Only the base directory is writable here. The owner portal stays on its
// existing site with its own audiences, bindings and project membership.
export async function recordMembership(run,identity,workspace,apply){
  const {email,issuer}=identity;
  const {name,host,slug,project,portfolio}=workspace;
  if(!validPortal(workspace))throw Error("Invalid workspace destination or label");
  // Old operator inputs may verify a legacy label. Never add a project
  // title to the directory. The existing schema needs a non-null value.
  const read=async()=>{
    const [row]=await run(`SELECT name,host,slug,project,portfolio,enabled,role FROM workspace_memberships
      WHERE issuer=? AND email=? AND (host=? OR name=? COLLATE NOCASE)`,[issuer,email,host,name]);
    if(!row)return false;
    if(row.name!==name||row.host!==host||row.slug!==slug||
       (row.project&&project!==undefined&&row.project!==project)||
       row.portfolio!==portfolio||row.enabled!==1||row.role!=="owner")
      throw Error("Existing workspace membership differs. Review it before making changes.");
    return true;
  };
  if(await read())return "current";
  if(!apply)return "planned";
  await run(`INSERT INTO workspace_memberships(id,issuer,email,role,name,host,slug,project,portfolio)
    VALUES(?,?,?,'owner',?,?,?,?,?) ON CONFLICT DO NOTHING`,
    [crypto.randomUUID(),issuer,email,name,host,slug,"",portfolio]);
  if(!await read())throw Error("Workspace membership could not be verified");
  return "registered";
}

export function verifiedWorkspace(input,base,site){
  const {target,receipt,prior}=site;
  const entry={name:input.name,host:target.host,slug:target.slug,project:input.project,
    portfolio:receipt.privateProjects?.length?1:0};
  if(!validPortal(entry)||target.host!==input.host||target.slug!==input.slug||target.client!==input.client||
    !site.reviewed||site.previous!==prior.deployed||!prior.digest||receipt.pendingProject||
    receipt.issuer!==base.issuer||site.operator.email!==base.email||receipt.db===base.db||
    !receipt.editorAud||[base.audience,base.workspace,receipt.viewerAud].includes(receipt.editorAud))
    throw Error("Verify separate workspaces and the same approved owner before registration");
  return entry;
}

export async function registerWorkspace(operator,input,apply){
  const clients=registeredClients();
  if(!clients.includes(input?.client)||input.client===pilot.client)throw Error("Unknown portal");
  const check=async()=>{
    const store=journal(input.client),data=store.read();
    selectPortal(input,clients,data);
    const {receipt,access}=await verifyPilot(operator);
    const {WORKSPACE_AUD:workspace}=await workspaceAccess(operator,receipt,false);
    const {run}=await currentBase(operator);
    const site=portalSite(store,data,await portalBundle());
    // This preflight verifies the deployed domain, Access apps and policies,
    // editor owner, enabled project grants and reviewed portal snapshot.
    const verified=await prepareReviewed(operator,site,access.issuer,fetch);
    const base={...access,workspace,db:receipt.state.db,email:operator.email};
    const entry=verifiedWorkspace(input,base,verified);
    const result=await recordMembership(run,base,entry,apply);
    console.log("Base workspace membership",result,"· owner verified · portfolio",!!entry.portfolio);
  };
  return apply?exclusive(".publish",()=>exclusive(pilot.client,check)):check();
}
