import {readFileSync} from "node:fs";
import {query} from "./provision.mjs";
import {requireVersion} from "./release-version.mjs";

export const profileStatement=readFileSync(new URL("profile.sql",import.meta.url),"utf8").trim()
  .replace(" IF NOT EXISTS","").replace(/;$/,"");

export async function profileStatus(run){
  const rows=await run("SELECT type,sql FROM sqlite_master WHERE name='workspace_profiles' COLLATE NOCASE");
  if(!rows.length)return "missing";
  const normalize=sql=>sql.trim().replace(/\s+/g," ");
  if(rows.length!==1||rows[0].type!=="table"||normalize(rows[0].sql)!==normalize(profileStatement))
    throw Error("Unexpected workspace profile schema. Review before publishing");
  return "current";
}

export function reviewedProfiles(entry){
  return profileStatus(sql=>query(entry.operator.api,entry.receipt.db,sql));
}

export async function createProfiles(entry){
  await requireVersion(entry,entry.previous);
  const run=sql=>query(entry.operator.api,entry.receipt.db,sql);
  await run(profileStatement);
  if((await run("SELECT 1 FROM workspace_profiles LIMIT 1")).length||await profileStatus(run)!=="current")
    throw Error("Expected an empty workspace profile table");
}
