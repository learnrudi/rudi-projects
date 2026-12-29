import {readFileSync} from "node:fs";

const names=["workspace_owners","workspace_setups","workspace_support","workspace_preconditions","workspace_guard","workspace_unit_archive","workspace_unit_receipts"];
names.push("workforce_capabilities","workforce_sources","workforce_policies","workforce_programs",
  "workforce_leave","workforce_owner_disabled","workforce_owner_removed","workforce_archive","workforce_revalidate","workforce_withdrawn");
const source=["workspace","workforce"].map(name=>readFileSync(new URL("../"+name+".sql",import.meta.url),"utf8")).join("\n").replace(/^--.*$/gm,"");
const statements=source.trim().split(/;\n\n/).map(sql=>sql.trim());
const normalize=sql=>sql.replace(" IF NOT EXISTS","").replace(/;$/,"").replace(/\s+/g," ").trim();

// Provision just the existing owner's setup objects. Never create a grant,
// touch a portal database or replace an existing object with a different shape.
export async function setupSchema(run,apply=false){
  const rows=await run("SELECT name,sql FROM sqlite_schema WHERE name COLLATE NOCASE IN ("+names.map(()=>"?").join(",")+")",names);
  const missing=[];
  for(const name of names){
    const found=statements.filter(sql=>sql.match(/^CREATE (?:TABLE|TRIGGER|VIEW) IF NOT EXISTS (\w+)/)?.[1]===name);
    if(found.length!==1)throw Error("Missing setup definition.");
    const row=rows.find(r=>r.name.toLowerCase()===name);
    if(!row)missing.push(found[0]);
    else if(!row.sql||normalize(row.sql)!==normalize(found[0]))throw Error("Unexpected setup schema.");
  }
  if(apply&&missing.length){
    for(const sql of missing)await run(sql);
    if(!await setupSchema(run))throw Error("Incomplete setup migration.");
    return true;
  }
  return !missing.length;
}
