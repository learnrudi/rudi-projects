import {webOwner} from "./web-owner-operator.mjs";
import {workspaceBranding} from "./workspace-branding.mjs";
import {workspaceDomain} from "./workspace-domain-setup.mjs";
import {inventory} from "./access-inventory.mjs";
import {registerWorkspace} from "./workspace-registration.mjs";
import {setupPortalGuests} from "./portal-guests.mjs";
import {setupGuests} from "./setup-guests.mjs";
import {activateWorkspace} from "./workspace-deploy.mjs";
import {setupFileSharing} from "./file-setup.mjs";
import {publish} from "./publish.mjs";
import {enableSchedule} from "./activity-operator.mjs";
import {serve} from "./server.mjs";
import {launch} from "./launch.mjs";
import {readFileSync} from "node:fs";
import {verify} from "./verify.mjs";
import {connect} from "./account.mjs";
import {refreshDesign} from "./rudi-design.mjs";
import {testRudi} from "./rudi-check.mjs";

try{
  if(!process.env.PROJECTS_ACCESS_TOKEN)throw Error("Missing Access credential");
  const mode=process.argv[2];
  if(["--plan-client-folders","--connect-client-folders"].includes(mode)){
    const {folderOperator}=await import("./folder-operator.mjs");
    const result=await folderOperator(JSON.parse(readFileSync(0,"utf8")),mode==="--connect-client-folders");
    console.log(JSON.stringify(result));
  }
  else if(mode==="--verify")await verify();
  else if(["--plan-web-owner","--apply-web-owner"].includes(mode)){
    const result=await webOwner(connect(),JSON.parse(readFileSync(0,"utf8")),mode==="--apply-web-owner");
    console.log(JSON.stringify(result));
  }
  else if(["--plan-workspace-branding","--apply-workspace-branding"].includes(mode))
    await workspaceBranding(connect(),mode==="--apply-workspace-branding");
  else if(mode==="--access-inventory")await inventory(connect());
  else if(mode==="--setup-guest-access")await setupGuests(connect());
  else if(mode==="--setup-portal-guests")await setupPortalGuests(connect(),JSON.parse(readFileSync(0,"utf8")));
  else if(["--plan-base","--publish-base"].includes(mode))await publish(connect(),mode==="--publish-base",{baseOnly:true});
  else if(["--plan-base-invites","--publish-base-invites"].includes(mode))
    await publish(connect(),mode==="--publish-base-invites",{baseOnly:true,enableInvites:true});
  else if(["--plan-workspace-membership","--register-workspace-membership"].includes(mode))
    await registerWorkspace(connect(),JSON.parse(readFileSync(0,"utf8")),mode==="--register-workspace-membership");
  else if(["--plan-rudi-workspace-domain","--setup-rudi-workspace-domain"].includes(mode))
    await workspaceDomain(connect(),mode==="--setup-rudi-workspace-domain",true);
  else if(["--plan-workspace-domain","--setup-workspace-domain"].includes(mode))await workspaceDomain(connect(),mode==="--setup-workspace-domain");
  else if(mode==="--setup-file-sharing")await setupFileSharing(connect());
  else if(mode==="--setup-workspace")await activateWorkspace(connect());
  else if(["--plan-release","--publish","--deploy-workspace","--deploy-activity"].includes(mode)){
    const operator=connect();
    await publish(operator,mode!=="--plan-release");
    if(mode==="--deploy-activity")await enableSchedule(operator.api);
  }
  else if(mode==="--check-design"||mode==="--deploy-design")await refreshDesign(connect(),mode==="--deploy-design");
  else if(mode==="--test-rudi")await testRudi(connect());
  else if(mode==="--serve")await serve(connect());
  else if(mode==="--launch"){
    const input=JSON.parse(readFileSync(0,"utf8"));
    const result=await launch(connect(),input);
    if(result.folder)console.log("Verified client folder",result.folder);
    console.log(result.existing?"Verified existing project":"Project active",result.url);
  }else throw Error("Unknown operator action");
}catch(error){
  console.error("Operator paused.",error instanceof SyntaxError?"Invalid input JSON":error.message);
  process.exitCode=1;
}
