import {readFileSync} from "node:fs";
import {cadence} from "./github.mjs";
import {pilot} from "./account.mjs";

const path="/workers/scripts/"+pilot.worker+"/schedules";

export async function verifySchedule(api){
  const {schedules}=await api(path);
  if(!Array.isArray(schedules)||schedules.length>1||schedules.some(s=>s.cron!==cadence))
    throw Error("Unexpected Worker schedule. Preserve it and review.");
  return schedules.length===1;
}

export async function enableSchedule(api){
  if(!await verifySchedule(api))await api(path,{method:"PUT",body:[{cron:cadence}]});
  if(!await verifySchedule(api))throw Error("GitHub check schedule was not confirmed");
  console.log("Verified the 15-minute GitHub schedule.");
}

export async function prepareLog(run,email){
  const schema=readFileSync(new URL("./activity.sql",import.meta.url),"utf8");
  for(const statement of schema.trim().split(/;\n\n/))await run(statement);
  // Older edit receipts have no field-level diffs. Preserve their timestamps
  // without inventing changes or duplicating revisions already in the log.
  await run(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT e.project,'edit:'||e.revision,e.revision,e.saved_at,'{"kind":"legacy"}'
      FROM edits e JOIN projects p ON e.project=p.slug JOIN members m ON m.project=p.slug
      WHERE p.slug=? AND p.client=? AND p.active=1 AND m.enabled=1 AND m.email=? AND m.role='owner'
        AND NOT EXISTS (SELECT 1 FROM plan_activity a WHERE a.project=e.project AND a.revision=e.revision)
      ORDER BY e.saved_at`,[pilot.slug,pilot.client,email]);
}
