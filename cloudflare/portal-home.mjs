import {execFileSync} from "node:child_process";
import {dirname,join} from "node:path";
import {realpathSync} from "node:fs";
import {fileURLToPath,pathToFileURL} from "node:url";

// Keep the configured operator and its private journals on the release Mac.
// A linked source checkout must never fork that state.
export function primaryCheckout(){
  const root=fileURLToPath(new URL("../",import.meta.url));
  const common=execFileSync("git",["-C",root,"rev-parse","--path-format=absolute","--git-common-dir"],
    {encoding:"utf8",env:{PATH:process.env.PATH,HOME:process.env.HOME}}).trim();
  const primary=dirname(common);
  if(common!==join(primary,".git")||realpathSync(common)!==common)throw Error("Check the primary checkout");
  return pathToFileURL(primary+"/");
}
