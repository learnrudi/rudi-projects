import {readFileSync} from "node:fs";
import {pilot} from "./account.mjs";
import {exclusive,journal,registeredClients} from "./journal.mjs";
import {portalSite} from "./portal-store.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {prepareReviewed} from "./reviewed-release.mjs";
import {verifyPilot} from "./verify.mjs";
import {registerGuests} from "./setup-guests.mjs";
import {verifySender} from "./invite-sender.mjs";
import {query} from "./provision.mjs";

export function selectPortal(input,clients,data){
  const {target}=data?.portal??{};
  if(!target||!input||!clients.includes(input.client)||input.client===pilot.client||
    target.client!==input.client||target.slug!==input.slug||target.host!==input.host||
    !/^[a-z0-9-]+$/.test(target.slug)||target.slug==="shared"||target.host===pilot.host||
    !/^[a-z0-9-]+$/.test(target.host.split(".")[0])||target.host.split(".").slice(1).join(".")!==pilot.zone)
    throw Error("Expected a matching registered client portal");
  return target;
}

// Separate, explicit operator action. Existing sign-in policies are immutable.
// The new route cannot serve a guest until a verified Worker switch and grant.
export async function setupPortalGuests(operator,input){
  const clients=registeredClients();
  if(!clients.includes(input?.client)||input.client===pilot.client)throw Error("Unknown portal");
  return exclusive(".publish",()=>exclusive(input.client,async()=>{
    const store=journal(input.client),data=store.read();
    const target=selectPortal(input,clients,data);
    const {api,account}=operator;
    const {access}=await verifyPilot(operator);
    const source=await portalBundle();
    const check=()=>prepareReviewed(operator,portalSite(store,store.read(),source),access.issuer,fetch);
    const before=await check();
    const zones=await api("/zones?account.id="+account+"&name="+pilot.zone);
    const zone=zones.find(z=>z.name===pilot.zone&&z.status==="active"&&z.account.id===account);
    if(!zone)throw Error("Expected active portal zone");
    await verifySender(api,zone.id);
    const {db,editorAud,viewerAud}=before.receipt;
    if(!data.sharedAccess){
      const sql=readFileSync(new URL("portal.sql",import.meta.url),"utf8");
      const statement=sql.trim().split(/;\n\n/).find(s=>s.includes("CREATE TABLE IF NOT EXISTS portal_approvals ("));
      if(!statement)throw Error("Missing portal approval schema");
      await query(api,db,statement);
      const approvals=await query(api,db,"SELECT viewer_id,approved_by,approved_at FROM portal_approvals LIMIT 1");
      if(approvals.length)throw Error("Unexpected existing portal approvals");
    }
    await registerGuests(api,store,access.issuer,[editorAud,viewerAud],fetch,data.portal);
    const after=await check();
    if(before.before.hash!==after.before.hash||before.previous!==after.previous||after.target.host!==target.host)
      throw Error("Portal changed during registration");
    console.log("Portal guest sign-in verified. Access preserved",after.before.hash.slice(0,16));
  }));
}
