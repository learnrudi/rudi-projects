import {versionName,trashThrough} from "../version-index.mjs";
import {versionsInstalled} from "../initiative-versions.mjs";
import {scope} from "./owner-scope.mjs";

// A numbered checkpoint is a landmark, never a write destination. Recheck
// membership and bind the label to precisely the live revision being returned.
export async function currentVersion(db,email,row){
  if(!await versionsInstalled(db))return;
  const latest=await db.prepare(`SELECT v.number,${versionName} AS label,v.revision FROM
    (SELECT p.slug ${scope} AND i.plan_uuid=? AND p.revision=?
      AND EXISTS(SELECT 1 FROM organization_accounts a WHERE a.email=m.email AND a.organization='rudi' AND a.enabled=1)) live
    LEFT JOIN initiative_version_records v ON v.project=live.slug AND v.number>${trashThrough("live")}
      AND v.number=(SELECT max(number) FROM initiative_version_records WHERE project=live.slug)`)
    .bind(email,row.id,row.revision).first();
  if(!latest)return null;
  return {target:"current",revision:row.revision,latestVersion:latest.number??0,label:latest.label,
    changedSinceVersion:latest.number?latest.revision!==row.revision:null};
}

export const accountGuard=` AND EXISTS(SELECT 1 FROM organization_accounts a
  WHERE a.email=m.email AND a.organization='rudi' AND a.enabled=1)`;
export const versionScope=` AND p.client='rudi-online'
  AND NOT EXISTS(SELECT 1 FROM workspace_client_plans c WHERE c.project=p.slug AND c.client_id IS NOT NULL)`;
export const guardVersion=versionScope+` AND coalesce((SELECT max(number) FROM initiative_version_records
  WHERE project=p.slug AND number>${trashThrough("p")}),0)=?`;
