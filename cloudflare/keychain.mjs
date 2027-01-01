import {readFileSync} from "node:fs";
import {getDefaultResultOrder} from "node:dns";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

import {routeRelease} from "./release-credentials.mjs";
import {primaryCheckout} from "./portal-home.mjs";
const mode=process.argv[2]??"--verify";
const web=["--plan-stage-owners","--apply-stage-owners","--plan-web-staging","--setup-web-staging","--verify-web-staging"].includes(mode);
const remote=["--inspect-outreach-owner","--plan-outreach-owner","--prepare-outreach-owner","--update-outreach-owner",
  "--verify-outreach-owner","--rollback-outreach-owner","--plan-setup-owner","--migrate-setup-owner",
  "--plan-session-owner","--apply-session-owner","--diagnose-session-owner",
  "--plan-writer-owner","--update-writer-owner","--verify-writer-owner","--rollback-writer-owner",
  "--plan-directory-owner","--migrate-directory-owner","--inspect-maintenance-owner","--plan-maintenance-owner","--update-maintenance-owner","--resume-maintenance-owner",
  "--verify-maintenance-owner","--rollback-maintenance-owner","--plan-callback-owner","--apply-callback-owner",
  "--plan-reader-owner","--update-reader-owner","--verify-reader-owner","--rollback-reader-owner",
  "--plan-identity-owner","--update-identity-owner","--verify-identity-owner","--rollback-identity-owner",
  "--plan-mcp-owner","--deploy-mcp-owner","--verify-mcp-owner","--update-mcp-owner","--rollback-mcp-owner",
  "--plan-mcp-staging","--deploy-mcp-staging","--verify-mcp-staging"].includes(mode);
const folders=["--plan-client-folders","--connect-client-folders"].includes(mode);
const portal=["--plan-portfolio","--publish-portfolio","--plan-portal-project","--add-portal-project"].includes(mode);
if(process.argv.length>3||!web&&!remote&&!portal&&!folders&&!["--plan-web-owner","--apply-web-owner","--plan-workspace-branding","--apply-workspace-branding","--verify","--access-inventory","--enable-release-service","--test-rudi","--launch","--serve","--check-design","--deploy-design",
  "--setup-portal-guests","--setup-guest-access","--plan-base","--publish-base","--plan-workspace-membership","--register-workspace-membership","--plan-base-invites","--publish-base-invites","--plan-rudi-workspace-domain","--setup-rudi-workspace-domain","--plan-workspace-domain","--setup-workspace-domain","--setup-file-sharing","--setup-workspace","--plan-release","--publish","--deploy-workspace","--deploy-activity"].includes(mode))
  throw Error("Unknown Projects action. Use --plan-release to check the release inventory.");
if(mode.endsWith("-outreach-owner")){
  const {activeClient}=await import("./client-folders.mjs");
  if(!activeClient())throw Error("Open the registered client workspace first.");
}
if(routeRelease(mode,primaryCheckout()))process.exit(0);
const script=fileURLToPath(new URL(web?"./stage-setup.mjs":remote?"./remote-mcp/operator.mjs":portal?"./portal-operator.mjs":"./operator.mjs",import.meta.url));
const file=new URL("private/cloudflare-operator.local.json",web||remote||portal||folders?primaryCheckout():new URL("../",import.meta.url));
const {vault}=JSON.parse(readFileSync(file,"utf8"));
if(typeof vault!=="string"||!/^[- a-z0-9_]{1,80}$/i.test(vault))throw Error("Invalid operator vault");
const {HOME,PATH,TMPDIR,USER,LOGNAME,LANG}=process.env;
// Forward the DNS preference alone. The provisioner must not inherit arbitrary Node flags.
const dns=getDefaultResultOrder()==="ipv4first"?["--dns-result-order=ipv4first"]:[];
const result=spawnSync("op",["run","--",process.execPath,...dns,script,mode],{
  stdio:"inherit",env:{HOME,PATH,TMPDIR,USER,LOGNAME,LANG,
    PROJECTS_ACCESS_TOKEN:"op://"+vault+"/RUDI Projects Provisioner/credential"}
});
process.exitCode=result.status??1;
