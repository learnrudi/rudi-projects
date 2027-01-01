import {currentBase} from "./publish.mjs";
import {exclusive} from "./journal.mjs";
import {pilot} from "./account.mjs";
import {verifyPilot} from "./verify.mjs";
import {workspaceAccess} from "./workspace-deploy.mjs";
import {privateWorkspaceHost} from "./workspace-address.mjs";
import {setupHost,workspaceHost} from "./workspace-domain.mjs";

export function workspaceDomain(operator,apply,privatePath=false){
  return exclusive(".publish",()=>exclusive(pilot.client,async()=>{
    const {zoneId:zone}=await currentBase(operator,privatePath?{pendingPrivateHost:true}:{pendingHost:true});
    const {api}=operator;
    const {receipt,access}=await verifyPilot(operator);
    const verify=async()=>{
      const {WORKSPACE_AUD}=await workspaceAccess(operator,receipt,false);
      const app=await api("/access/apps/"+receipt.state.workspaceApp);
      if(app.id!==receipt.state.workspaceApp||app.aud!==WORKSPACE_AUD)throw Error("Workspace identity changed");
      return app;
    };
    const status=await setupHost({api,zone,app:await verify(),issuer:access.issuer,apply,verify,privatePath});
    console.log(privatePath?privateWorkspaceHost:workspaceHost,"Access",status.access,"Worker domain",status.domain);
  }));
}
