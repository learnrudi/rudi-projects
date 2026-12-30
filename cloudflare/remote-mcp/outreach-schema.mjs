import {readFileSync} from "node:fs";
import {validId} from "../workspace-clients.mjs";

// Reuse only the existing immutable plan identity and append-only receipt schema.
// Do not install task feeds, GitHub sync, or assign IDs to neighboring projects.
const parts=file=>readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8")
  .replace(/^--.*$/gm,"").trim().split(/;\n\n/).map(s=>s.trim());
const manager=parts("manager"),activity=parts("activity");
function statement(name){
  const found=[...manager,...activity].find(sql=>sql.includes("IF NOT EXISTS "+name+" "));
  if(!found)throw Error("Missing approved schema definition.");
  return found;
}
const tables={
  plan_ids:statement("plan_ids"),keep_plan_id:statement("keep_plan_id"),retain_plan_id:statement("retain_plan_id"),
  plan_activity:statement("plan_activity"),keep_activity_updates:statement("keep_activity_updates"),
  keep_activity_deletes:statement("keep_activity_deletes"),
  client_workspace_identity:`CREATE TABLE IF NOT EXISTS client_workspace_identity (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), client TEXT NOT NULL UNIQUE, organization TEXT NOT NULL UNIQUE)`
};
export const clientIdentitySQL=tables.client_workspace_identity;
const normalize=sql=>sql.replace(" IF NOT EXISTS","").replace(/;$/,"").replace(/\s+/g," ").trim();

export async function campaignSchema(run,{client,slug},apply=false){
  const names=Object.keys(tables);
  const rows=await run("SELECT name,sql FROM sqlite_schema WHERE name IN ("+names.map(()=>"?").join(",")+")",names);
  for(const {name,sql} of rows)if(normalize(sql)!==normalize(tables[name]))throw Error("Unexpected campaign schema.");
  const missing=names.filter(name=>!rows.some(row=>row.name===name));
  const [workspace]=missing.includes("client_workspace_identity")?[]:
    await run("SELECT client,organization FROM client_workspace_identity WHERE singleton=1");
  const [plan]=missing.includes("plan_ids")?[]:await run("SELECT plan_uuid FROM plan_ids WHERE project=?",[slug]);
  if(workspace&&(workspace.client!==client||!validId(workspace.organization))||plan&&!validId(plan.plan_uuid))
    throw Error("Identity conflict. Preserve existing IDs.");
  const pending=[...missing,...(!workspace?["organization"]:[]),...(!plan?["campaign"]:[])];
  if(apply&&pending.length){
    for(const name of missing)await run(tables[name]);
    if(!workspace)await run("INSERT INTO client_workspace_identity(singleton,client,organization) VALUES(1,?,?)",[client,crypto.randomUUID()]);
    if(!plan)await run("INSERT INTO plan_ids(project) VALUES(?)",[slug]);
    return campaignSchema(run,{client,slug});
  }
  return {pending,organization:workspace?.organization,id:plan?.plan_uuid};
}
