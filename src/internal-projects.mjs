// This entry point accepts server bindings only. Cloud owns sign-in, session
// locks, RLS, transaction boundaries, the project writer and decision storage.
import {createEditor} from "./managed-runtime.mjs";
import {page} from "./shell.mjs";

const required=["ApprovalUiService","browserToken","UiError","failure","canReadPilot","finalizeAuthority",
  "rejectLegacyRestricted","ProjectAuthorizationService","workJson","readProject","scopeWork","workPeople",
  "changeProject","activePeople","scopedView","isProjectAuthorizationDecision"];

export function createInternalProjects(api,options,binding){
  const {tenantId,workspaceId,projectId,recordDecision,rows}=binding;
  const origin=new URL(options.publicOrigin);
  const local=origin.protocol==="http:"&&origin.hostname==="127.0.0.1";
  if(origin.origin!==options.publicOrigin||(!local&&(origin.protocol!=="https:"||options.secureCookies!==true))||
    !required.every(key=>typeof api[key]==="function")||typeof options.identity?.authenticate!=="function"||
    (rows!==undefined&&typeof rows!=="function")||
    Object.keys(binding).some(k=>!["tenantId","workspaceId","projectId","recordDecision","rows"].includes(k)))
    throw Error("Invalid internal Projects host.");
  const scope=Object.freeze({tenantId,workspaceId,projectId});
  const editor=createEditor(api,options,{...scope,recordDecision,rows,teamPermissions:true,internalOnly:true},
    page({connected:true}));
  const loadCollaboration=editor.collaboration(event=>recordDecision(event,{scope,requestedBy:event.actor.id}));
  return {path:editor.path,fetch:editor.fetch,
    projectWork:{workspaces:[{workspaceId,creators:[]}],sharesEnabled:false,loadCollaboration}};
}
