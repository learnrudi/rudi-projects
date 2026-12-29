import {reviewedProfiles,createProfiles,profileStatement} from "./profile-schema.mjs";
import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {signature} from "./client-access.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {selectPortal} from "./portal-guests.mjs";
import {portalSite} from "./portal-store.mjs";
import {applyReviewed,prepareReviewed} from "./reviewed-release.mjs";
import {requireVersion} from "./release-version.mjs";
import {membershipPlan} from "./portal-membership-release.mjs";
import {directoryPlan} from "./portal-directory-release.mjs";
import {query} from "./provision.mjs";

// Limit Worker and schema changes to a portal whose complete project set has been reviewed.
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
  return releaseReviewedPortfolio(review,apply,input.proof,input.people,input.membership);
}

// Reuse only the requested table definition. Never rerun project setup or
// populate source mappings from slugs on an existing reviewed portal.
function sourceTable(name="portfolio_sources",file="schema.sql"){
  const schema=readFileSync(new URL(file,import.meta.url),"utf8");
  const statement=schema.match(/^CREATE TABLE IF NOT EXISTS \w+ \([^;]+\);$/gm)?.find(s=>s.startsWith("CREATE TABLE IF NOT EXISTS "+name+" ("));
  if(!statement)throw Error("Missing portfolio source schema");
  // A concurrent creation must stop this release, even with matching columns.
  return statement.replace(" IF NOT EXISTS","").slice(0,-1);
}

async function sourceStatus({operator,receipt},statement,name="portfolio_sources"){
  const rows=await query(operator.api,receipt.db,
    "SELECT type,sql FROM sqlite_master WHERE name=? COLLATE NOCASE",[name]);
  if(!rows.length)return "missing";
  const normalize=sql=>sql.trim().replace(/\s+/g," ");
  if(rows.length!==1||rows[0].type!=="table"||normalize(rows[0].sql)!==normalize(statement))
    throw Error("Unexpected portfolio source schema. Review before publishing");
  return "current";
}

async function createSourceTable(entry,statement,name="portfolio_sources"){
  await requireVersion(entry,entry.previous);
  const {operator,receipt}=entry;
  await query(operator.api,receipt.db,statement);
  const rows=await query(operator.api,receipt.db,"SELECT 1 FROM "+name+" LIMIT 1");
  if(rows.length||await sourceStatus(entry,statement,name)!=="current")
    throw Error("Expected an empty portfolio source table");
}

export async function releaseReviewedPortfolio(review,apply,approvedProof,people,membership=false){
  const entry=await review();
  const projects=await summary(entry);
  const {build,before,previous,target,receipt}=entry;
  const statement=sourceTable();
  const portfolioSources=await sourceStatus(entry,statement);
  const table="portal_initiative_access";
  const accessStatement=sourceTable(table,"portal.sql");
  const initiativeAccess=await sourceStatus(entry,accessStatement,table);
  const profiles=await reviewedProfiles(entry);
  if(entry.profiles&&profiles!==entry.profiles)throw Error("Workspace profile schema changed");
  const worker=entry.change?"update":"current";
  if(people&&initiativeAccess!=="current")throw Error("Check initiative access before profile migration");
  const directory=people?await directoryPlan(entry,people):null;
  if(membership!==false&&(membership!==true||directory?.report.status!=="current"))
    throw Error("Verify the current directory before enrolling sign-ins");
  const org=membership?await membershipPlan(entry):null;
  const enroll=org?.report.status==="planned";
  const proof=signature([org?.proof,directory?.proof,target,receipt.db,previous,build,before.hash,projects,worker,portfolioSources,statement,profiles,profileStatement,initiativeAccess,accessStatement]);
  const result={host:target.host,build,projects,inventory:before.hash,version:previous,worker,portfolioSources,profiles,initiativeAccess};
  if(directory)result.directory=directory.report;
  if(org)result.membership=org.report;
  const change=enroll||directory?.report.status==="planned"||entry.change||initiativeAccess==="missing"||portfolioSources==="missing"||profiles==="missing";
  if(!apply)return {...result,proof,status:change?"planned":"current"};
  if(approvedProof!==proof)throw Error("Review this exact portfolio release before publishing");
  if(!change)return {...result,status:"current"};
  if(portfolioSources==="missing")await createSourceTable(entry,statement);
  if(initiativeAccess==="missing")await createSourceTable(entry,accessStatement,table);
  await directory?.migrate();
  if(entry.change)await applyReviewed({...entry,profiles});
  else if(profiles==="missing")await createProfiles(entry);
  if(enroll){
    const live=entry.change?await review():entry;
    if(live.change||live.build!==build||live.receipt.db!==receipt.db||live.before.hash!==before.hash||
      (await membershipPlan(live)).proof!==org.proof)throw Error("Recheck sign-ins before migration");
    await org.migrate(live);
  }
  const after=await review();
  if(await sourceStatus(after,accessStatement,table)!=="current"||after.change||await reviewedProfiles(after)!=="current"||after.before.hash!==before.hash||after.receipt.db!==receipt.db||after.build!==build||
    (!entry.change&&after.previous!==previous)||await sourceStatus(after,statement)!=="current"||
    !isDeepStrictEqual(await summary(after),projects))
    throw Error("Recheck the portal version and project inventory");
  if(org){
    result.membership=(await membershipPlan(after)).report;
    if(result.membership.status!=="current"||result.membership.inventory!==org.report.inventory)
      throw Error("Membership verification failed");
  }
  if(directory){
    result.directory=(await directoryPlan(after,people)).report;
    if(result.directory.status!=="current"||result.directory.grouping!==directory.report.grouping)throw Error("Directory verification failed");
  }
  return {...result,version:after.previous,worker:"current",portfolioSources:"current",profiles:"current",initiativeAccess:"current",status:"published"};
}
