import {isDeepStrictEqual as same} from "node:util";
import {journal,registeredClients} from "../journal.mjs";
import {pilot} from "../account.mjs";
import {portalSite} from "../portal-store.mjs";
import {portalBundle} from "../portal-bundle.mjs";
import {prepareReviewed} from "../reviewed-release.mjs";
import {selectPortal} from "../portal-guests.mjs";
import {verifiedWorkspace} from "../workspace-registration.mjs";
import {query} from "../provision.mjs";
import {validId} from "../workspace-clients.mjs";
import {releaseOwner,reviewedBuild} from "./owner-release.mjs";

// Separate operator action from the owning workspace. Never accept a D1 ID,
// bucket name or deployment partition from a conversational tool argument.
export function readerBindings(input,base,entry,row){
  const verified=verifiedWorkspace(input,base,entry);
  if(entry.change||entry.prior.digest!==entry.digest||!validId(row?.id)||
     !entry.target.bucket||entry.target.bucket===pilot.bucket||entry.receipt.editorAud===base.mcp||base.audiences?.includes(entry.receipt.editorAud)||
     !["name","host","slug","portfolio"].every(key=>verified[key]===row[key]))
    throw Error("Read scope does not match the active reviewed portal.");
  const {id,host,slug,name}=row;
  const route={id,host,slug,name,owner:base.email,issuer:base.issuer,client:entry.target.client,digest:entry.digest};
  return [{type:"d1",name:"PORTAL_DB",id:entry.receipt.db},{type:"r2_bucket",name:"PORTAL_FILES",bucket_name:entry.target.bucket},
    {type:"plain_text",name:"MCP_PORTAL",text:JSON.stringify(route)}];
}

export async function inspectReader(operator,base,input,registration={registeredClients,journal}){
  const clients=registration.registeredClients();
  if(!clients.includes(input?.client)||input.client===pilot.client)throw Error("Select one registered portal.");
  const store=registration.journal(input.client),data=store.read();
  selectPortal(input,clients,data);
  const [row]=await query(operator.api,base.db,`SELECT id,host,slug,name,portfolio FROM workspace_memberships
    WHERE issuer=? AND email=? AND role='owner' AND enabled=1 AND host=? AND name=?`,
    [base.issuer,base.email,input.host,input.name]);
  if(!row||row.slug!==input.slug)throw Error("No corresponding active owner directory entry.");
  const site=portalSite(store,data,await portalBundle());
  const entry=await prepareReviewed(operator,site,base.issuer,fetch);
  return {bindings:readerBindings(input,base,entry,row),entry};
}

export async function configureReader({operator,target,bindings,recheck,mode,base,reader}){
  const {from,portal}=reader;
  if(!validId(from))throw Error("Specify the accepted identity-only Worker version.");
  const {bindings:additions}=await inspectReader(operator,base,portal);
  const verify=async()=>{
    await recheck();
    if(!same(additions,(await inspectReader(operator,base,portal)).bindings))throw Error("Portal scope changed.");
  };
  return releaseOwner({operator,target,bindings,recheck:verify,mode,additions,
    baseline:{id:from,digest:reviewedBuild}});
}
