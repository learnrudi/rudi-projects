// Operator only. Construct the comparison catalog from reviewed application
// SQL in memory. Never execute SQL taken from a customer's sqlite_schema.
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {managedD1Object} from "./schema-upgrades.mjs";
import {signature} from "./client-access.mjs";
import {clientIdentitySQL} from "./remote-mcp/outreach-schema.mjs";

const objects=`SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL
  AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY name`;
const files=["schema","workspace","activity","agent-activity","profile","manager","directory","workforce",
  "portal","portal-people","portal-memberships","remote-mcp/identity"];
const source=name=>readFileSync(new URL(name+".sql",import.meta.url),"utf8");
const core=source("schema").trim().split(/;\n\n/);
const definition=row=>[row.type,row.name,row.tbl_name,row.sql];
const expected=new Map();
const groups=new Map();
function catalog(){
  const db=new DatabaseSync(":memory:");
  try{
    for(const file of files){
      db.exec(source(file));
      const created=db.prepare(objects).all().filter(row=>!expected.has(row.name));
      groups.set(file,created.map(row=>row.name));
      for(const row of created)expected.set(row.name,signature(definition(row)));
    }
    db.exec(clientIdentitySQL);
    const identity=db.prepare(objects).all().find(row=>row.name==="client_workspace_identity");
    expected.set(identity.name,signature(definition(identity)));
  }finally{db.close()}
}
catalog();

// Use the same reviewed definitions for the web and Owner release gates.
// An old base can lack the extension until the first web migration.
export async function verifyActivitySchema(run,{base,required=false}){
  const names=groups.get("agent-activity");
  const rows=await run("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name IN ("+
    names.map(()=>"?").join(",")+")",names);
  if(!rows.length&&!required)return false;
  if(!base||rows.length!==names.length||rows.some(row=>expected.get(row.name)!==signature(definition(row))))
    throw Error("Unexpected activity schema");
  return true;
}

// Customer campaign enrollment installs only the retained identity and
// append-only activity objects, independently of full task management.
const partial=new Set(["plan_ids","keep_plan_id","retain_plan_id","plan_activity",
  "keep_activity_updates","keep_activity_deletes"]);
// Old release registrations can predate the original tab layout snapshot.
// Only the whole documented pair may be absent, and only by explicit review.
const layouts=["original_tab_layouts","original_layout_by_project"];
function verifyGroups(names,preLayout){
  if(preLayout&&layouts.some(name=>names.has(name)))throw Error("Unexpected layout registration");
  for(const [file,group] of groups){
    const required=file==="schema"&&preLayout?group.filter(name=>!layouts.includes(name)):group;
    const found=required.filter(name=>names.has(name));
    if(found.length===required.length||(!found.length&&file!=="schema"))continue;
    if(["manager","activity"].includes(file)&&found.every(name=>partial.has(name))&&
        [...partial].every(name=>names.has(name)))continue;
    throw Error("Incomplete Workspace schema");
  }
}

export async function baseline(db,registration){
  if(registration.preLayout&&registration.newDatabase)throw Error("Cannot provision an old layout");
  const {results}=await db.prepare(objects).all();
  // Provisioning a completely empty customer database is explicitly opt-in.
  // An empty previously registered store is a recovery incident.
  if(!results.length&&registration.newDatabase===true&&registration.organization!=="rudi"&&
     !registration.onboardingD1&&!registration.releaseD1&&!registration.baseline){
    return {empty:true,hash:signature([core,clientIdentitySQL])};
  }
  const rows=results.filter(row=>!managedD1Object(row.name));
  for(const row of rows){
    if(expected.get(row.name)!==signature(definition(row)))throw Error("Unexpected Workspace schema");
  }
  const names=new Set(rows.map(row=>row.name));
  if(groups.get("agent-activity").some(name=>names.has(name))&&
     (registration.client!=="rudi"||registration.organization!=="rudi"||!names.has("plan_activity")))
    throw Error("Unexpected activity deployment");
  verifyGroups(names,registration.preLayout===true);
  const hash=signature(rows.map(definition));
  if(registration.baseline!==undefined&&registration.baseline!==hash)throw Error("Workspace baseline changed");
  return {empty:false,hash};
}

export async function initializeCustomer(db,{client,organization}){
  // Recheck emptiness inside the atomic batch, before even idempotent DDL.
  const guard=`SELECT CASE WHEN EXISTS (${objects}) THEN json('not empty') ELSE 1 END`;
  const bind="INSERT INTO client_workspace_identity(singleton,client,organization) VALUES(1,?,?)";
  await db.batch([db.prepare(guard),...core.map(sql=>db.prepare(sql)),db.prepare(clientIdentitySQL),
    db.prepare(bind).bind(client,organization)]);
}
