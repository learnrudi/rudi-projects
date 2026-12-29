import {workforceTools} from "./workforce-management.mjs";
// A stale host can still call workspace_context. Derive these field lists
// from the live registrations, including the nested inputs hosts may cache.
const keys=fields=>Object.keys(fields);
const nested=(fields,key)=>keys(fields[key].shape);
export const managementFields=new Map([
  ...workforceTools.map(key=>[key,keys]),
  ["business_units_list",keys],
  ["directory_list",keys],
  ["directory_merge_preview",keys],
  ["directory_merge_apply",keys],
  ["initiatives_create",keys],
  ["initiatives_update",keys],
  ["teams_member_save",fields=>({fields:keys(fields),member:nested(fields,"member")})],
  ["teams_inbox",keys],
  ["tasks_list",keys],
  ["tasks_save",fields=>({fields:keys(fields),task:nested(fields,"task")})],
  ["runs_read",keys],
  ["runs_update",fields=>({fields:keys(fields),actions:fields.action.options,file:keys(fields.file.unwrap().shape)})]
]);
