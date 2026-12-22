import {isDeepStrictEqual} from "node:util";
import {signature} from "./client-access.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {selectPortal} from "./portal-guests.mjs";
import {portalSite} from "./portal-store.mjs";
import {applyReviewed,prepareReviewed} from "./reviewed-release.mjs";
import {query} from "./provision.mjs";

// Only update the Worker of a portal whose complete project set has been reviewed.
export function checkPortfolio(input,clients,data){
  const target=selectPortal(input,clients,data);
  const {privateProjects,pendingProject,portalRelease}=data.resources;
  if(!privateProjects?.length||pendingProject||!isDeepStrictEqual(privateProjects,input.privateProjects)||
    !!portalRelease?.guests!==!!data.sharedAccess)throw Error("Verify the portal projects and complete pending changes");
  return target;
}

async function summary(entry){
  const {operator,receipt,target}=entry;
  const rows=await query(operator.api,receipt.db,`SELECT p.slug,COUNT(t.key) AS activities,
    MIN(json_extract(t.value,'$.start')) AS first,MAX(json_extract(t.value,'$.end')) AS last
    FROM projects p JOIN members m ON m.project=p.slug LEFT JOIN json_each(p.document,'$.tasks') t ON true
    WHERE p.client=? AND p.active=1 AND m.email=? AND m.role='owner' AND m.enabled=1 GROUP BY p.slug ORDER BY p.slug`,
    [target.client,operator.email]);
  const expected=[target.slug,...receipt.privateProjects].sort();
  if(!isDeepStrictEqual(rows.map(row=>row.slug),expected))throw Error("Unexpected portfolio membership");
  return rows;
}

export async function portfolioRelease({operator,store,issuer,input,apply,clients}){
  const source=await portalBundle();
  async function review(){
    const data=store.read();
    checkPortfolio(input,clients,data);
    return prepareReviewed(operator,portalSite(store,data,source),issuer,fetch);
  }
  const entry=await review();
  const projects=await summary(entry);
  const {build,before,previous,target}=entry;
  const proof=signature([target,previous,build,before.hash,projects]);
  const result={host:target.host,build,projects,inventory:before.hash,version:previous};
  if(!apply)return {...result,proof,status:entry.change?"planned":"current"};
  if(input.proof!==proof)throw Error("Review this exact portfolio release before publishing");
  if(!entry.change)return {...result,status:"current"};
  await applyReviewed(entry);
  const after=await review();
  if(after.change||after.before.hash!==before.hash||!isDeepStrictEqual(await summary(after),projects))
    throw Error("Recheck the portal version and project inventory");
  return {...result,version:after.previous,status:"published"};
}
