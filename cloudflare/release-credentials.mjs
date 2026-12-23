import {join} from "node:path";
import {homedir} from "node:os";
import {existsSync,lstatSync,writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";

const directory=join(homedir(),".rudi","release-access","rudi-projects");
const enabled=join(directory,"enabled");
const runner=join(directory,"runner");
const checkout=fileURLToPath(new URL("../",import.meta.url));

export const serviceActions=[
  "--verify","--access-inventory","--plan-base","--publish-base","--plan-release","--publish",
  "--deploy-workspace","--deploy-activity","--plan-base-invites","--publish-base-invites",
  "--plan-workspace-membership","--register-workspace-membership",
  "--plan-portfolio","--publish-portfolio","--plan-portal-project","--add-portal-project"
];

export function serviceMode(mode,active,primary){
  if(mode==="--enable-release-service"&&!primary)throw Error("Enable from the primary release checkout");
  if(mode==="--enable-release-service")return "--access-inventory";
  // Linked portal builds can contain different, unaccepted source. Never
  // silently substitute a primary-checkout build for the caller's version.
  return active&&primary&&serviceActions.includes(mode)?mode:null;
}

export function routeRelease(mode,primary){
  const action=serviceMode(mode,existsSync(enabled),primary.href===new URL("../",import.meta.url).href);
  if(!action)return;
  for(const path of [directory,runner]){
    const info=lstatSync(path);
    if(info.uid!==process.getuid()||info.mode&0o077||!(path===directory?info.isDirectory():info.isFile()))
      throw Error("Check the release runner's ownership and private permissions");
  }
  // The helper supplies its own fixed environment, working tree and program.
  // Keep the account token out of Node, Wrangler and every child of either.
  const result=spawnSync(runner,[action],{env:{},cwd:checkout,stdio:"inherit"});
  if(result.status!==0)throw Error("Service operation failed. Check Keychain and the dedicated Access reader. No credential fallback.");
  if(mode==="--enable-release-service"&&!existsSync(enabled)){
    writeFileSync(enabled,"rudi-projects\n",{mode:0o600,flag:"wx"});
    console.log("Enabled Projects release automation on this Mac.");
  }
  return true;
}
