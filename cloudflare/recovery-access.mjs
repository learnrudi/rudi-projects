// Operator only. Keep an independent, complete list of permitted rows outside
// the D1 rollback. Never promote an old role or recreate a missing grant.
import {createHash} from "node:crypto";
import {relationshipTables} from "./relationships-inventory.mjs";

const fixed=["agent_pilots","client_workspace_identity","relationship_settings","relationship_migrations",
  "workforce_capabilities","workforce_sources","workforce_policies","workforce_programs",
  "workforce_profiles","workforce_members","mcp_identity_links","workspace_profiles","project_tab_access","project_signin_links","original_tab_layouts","portfolio_sources",
  "workspace_invites","workspace_memberships","workspace_unit_settings","workspace_units","workspace_unit_plans","workspace_unit_archive","workspace_unit_receipts",
  "workspace_team_titles","workspace_team_choices","workspace_clients","workspace_client_plans","library_delivery",
  "portal_directory","portal_people","portal_assignments","portal_organizations","portal_memberships","portal_member_grants",
  "viewer_access","portal_approvals","portal_initiative_access","plan_ids","plan_sources","plan_github"];
const history=["initiative_version_records","agent_events","workspace_support","workspace_setups","operation_records","edits","workspace_activity","plan_activity","plan_sync"];
const grants={
  agent_devices:{active:"enabled=1",disable:"enabled=0",where:"id=?",args:r=>[r.id]},
  organization_accounts:{active:"enabled=1",disable:"enabled=0",where:"organization=? AND email=?",args:r=>[r.organization,r.email]},
  workspace_owners:{active:"enabled=1",disable:"enabled=0",where:"organization=? AND issuer=? AND subject=?",args:r=>[r.organization,r.issuer,r.subject]},
  members:{active:"enabled=1",disable:"enabled=0",where:"project=? AND email=?",args:r=>[r.project,r.email]},
  library_shares:{active:"revoked IS NULL",disable:"revoked=unixepoch()*1000",where:"id=?",args:r=>[r.id]},
  // Synthetic grant adapter only. An unknown production grant schema stops recovery.
  drill_app_grants:{active:"enabled=1",disable:"enabled=0",where:"id=?",args:r=>[r.id]}
};
const known=new Set(["projects",...fixed,...history,...relationshipTables,...Object.keys(grants)]);
const fingerprint=row=>createHash("sha256").update(JSON.stringify(row,Object.keys(row).sort())).digest("hex");

async function authorityTables(query){
  const rows=await query("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name");
  const names=rows.map(row=>row.name).filter(name=>!name.startsWith("sqlite_")&&!name.startsWith("_cf_"));
  if(!names.includes("projects")||!names.includes("members")||names.some(n=>!known.has(n)))
    throw Error("Unrecognized recovery schema");
  return names;
}

// SQL identifiers come only from the closed lists above. Unhandled permission
// changes (including tab downgrades) need review while the workspace is closed.
export async function permissions(query){
  const tables=await authorityTables(query);
  const rows=await query("SELECT slug,client,active FROM projects ORDER BY slug");
  const result={tables,projects:rows.map(fingerprint)};
  for(const name of fixed){
    if(tables.includes(name))result[name]=(await query("SELECT * FROM "+name)).map(fingerprint).sort();
  }
  for(const [name,rule] of Object.entries(grants)){
    if(!tables.includes(name))continue;
    const active=await query("SELECT * FROM "+name+" WHERE "+rule.active);
    result[name]=active.map(fingerprint).sort();
  }
  return result;
}

export async function reconcile(query,current){
  const tables=await authorityTables(query);
  if(JSON.stringify(tables)!==JSON.stringify(current.tables))throw Error("Restore changed schema");
  let denied=0;
  for(const [name,rule] of Object.entries(grants)){
    if(!tables.includes(name))continue;
    const allowed=new Set(current[name]);
    for(const row of await query("SELECT * FROM "+name+" WHERE "+rule.active)){
      if(allowed.has(fingerprint(row)))continue;
      await query("UPDATE "+name+" SET "+rule.disable+" WHERE "+rule.where,rule.args(row));
      denied++;
    }
  }
  return denied;
}
