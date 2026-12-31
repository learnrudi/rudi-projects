import {workforceTools} from "./workforce-management.mjs";
// A stale host can still call workspace_context. Derive these field lists
// from the live registrations, including the nested inputs hosts may cache.
const keys=fields=>Object.keys(fields);
const nested=(fields,key)=>keys(fields[key].shape);
export const managementFields=new Map([
  ...workforceTools.map(key=>[key,keys]),
  ["activity_list",keys],["log_activity",fields=>({fields:keys(fields),event:nested(fields,"event")})],
  ["business_units_list",keys],
  ["directory_list",keys],
  ["directory_merge_preview",keys],
  ["directory_merge_apply",keys],
  ["initiatives_create",keys],
  ["initiatives_update",keys],
  ["teams_member_save",fields=>({fields:keys(fields),member:nested(fields,"member")})],
  ["teams_inbox",keys],
  ["teams_list",keys],
  ["initiatives_read",keys],
  ["initiatives_analytics",keys],
  ["outreach_prospects",keys],
  ["outreach_sequences",keys],
  ["outreach_pipeline",keys],
  ["outreach_prospect",fields=>({fields:keys(fields),prospect:nested(fields,"prospect")})],
  ["outreach_sequence",fields=>({fields:keys(fields),sequence:nested(fields,"sequence")})],
  ["outreach_move",fields=>({fields:keys(fields),stages:fields.stage.options})],
  ["initiatives_connections",keys],
  ["initiatives_link",fields=>({fields:keys(fields),link:nested(fields,"link")})],
  ["documents_list",keys],
  ["documents_save",fields=>({fields:keys(fields),document:keys(fields.document.unwrap().shape)})],
  ["tasks_document",fields=>({fields:keys(fields),actions:fields.operation.options})],
  ["deliverables_list",keys],
  ["deliverables_save",fields=>({fields:keys(fields),deliverable:nested(fields,"deliverable")})],
  ["initiatives_section",keys],
  ["initiatives_propose_version",keys],
  ["initiatives_report",keys],
  ["tasks_list",keys],
  ["tasks_prerequisites",keys],
  ["tasks_prerequisite",fields=>({fields:keys(fields),prerequisite:keys(fields.prerequisite.unwrap().shape)})],
  ["tasks_save",fields=>({fields:keys(fields),task:nested(fields,"task"),kinds:fields.task.shape.kind.unwrap().options})],
  ["runs_read",keys],
  ["runs_update",fields=>({fields:keys(fields),actions:fields.action.options,file:keys(fields.file.unwrap().shape)})]
]);
