// Server-side adapter. The Cloud host supplies a trusted source root, its normal
// ApprovalUiOptions, and a fixed, enabled workspace/project plus policy loader.
import {isAbsolute,join} from "node:path";
import {pathToFileURL} from "node:url";
import {page} from "./shell.mjs";
import {createEditor,validateBinding} from "./managed-runtime.mjs";

export async function cloudApi(root,compiled=false){
  if(!isAbsolute(root))throw Error("An absolute Cloud root is required.");
  const load=file=>import(pathToFileURL(join(root,compiled?"apps/api/dist":"apps/api/src",file+(compiled?".js":".ts"))).href);
  const {isProjectAuthorizationDecision}=await import(pathToFileURL(join(root,
    "packages/app-contract/dist/project-authorization.js")).href);
  const {ApprovalUiService}=await load("approval-ui/service");
  const {browserToken}=await load("approval-ui/session");
  const {UiError}=await load("approval-ui/http");
  const {failure}=await load("approval-ui/errors");
  const {canReadPilot}=await load("db/permission-pilot");
  const {finalizeAuthority}=await load("managed-agents/authority-release");
  const {rejectLegacyRestricted}=await load("managed-agents/projection");
  const {ProjectAuthorizationService}=await load("services/project-authorization");
  const {workJson}=await load("project-work/http");
  const {readProject,scopeWork,workPeople}=await load("project-work/store");
  const {activePeople}=await load("project-work/collaboration");
  const {scopedView}=await load("project-work/scoped-view");
  const {changeProject}=await load("project-work/writes");
  return {ApprovalUiService,browserToken,UiError,failure,canReadPilot,finalizeAuthority,
    rejectLegacyRestricted,ProjectAuthorizationService,workJson,readProject,scopeWork,workPeople,
    changeProject,activePeople,scopedView,isProjectAuthorizationDecision};
}

export async function managedTasks(cloudRoot,options,binding){
  validateBinding(binding);
  return createEditor(await cloudApi(cloudRoot),options,binding,page({connected:true}));
}
