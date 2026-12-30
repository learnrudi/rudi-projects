import {createHash} from "node:crypto";

// Stable across rebuilds. The deployment digest is still computed separately
// over the final bytes, including this diagnostic fingerprint.
export function stampBuild(source){
  const marker="__WORKSPACE_BUILD_DIGEST__";
  if(source.split(marker).length!==2)throw Error("Expected one diagnostic build marker.");
  return source.replace(marker,createHash("sha256").update(source).digest("hex").slice(0,20));
}
