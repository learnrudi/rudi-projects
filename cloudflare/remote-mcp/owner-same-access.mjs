// Maintenance of an already-enrolled writer. Never enroll, migrate or alter
// any binding except the exact reviewed release digest on this path.
import {deployedWorker,deployedVersion} from "../provision.mjs";
import {bindingFingerprint,retainedSources} from "../retained-release.mjs";
import {reviewedBuild,releaseOwner} from "./owner-release.mjs";

const baseline={
  id:"1a56af6a-cd94-482e-b8c8-1b43dacb55ce",
  digest:"f3abf82d6f7120f5eab8ad164def521b74bc625b5ef534e9f8505b6134a60c6a"
};
const candidate="686023b0c601464627d790d2779ef4b59308ff7ecefe8aba9c1375bca9210d47";
const fingerprint="a3207286979ba940fecfbf8727ba28a3b41805e3def5fcbcfd405ec91ccea55c";

function check(ok){
  if(!ok)throw Error("Recheck the retained Owner build and unchanged writer access.");
}

export function sameAccess(bindings,digest,expected){
  const build=bindings.filter(b=>b.name==="MCP_BUILD");
  check(build.length===1&&build[0].type==="plain_text"&&build[0].text===digest);
  check(bindings.some(b=>b.name==="MCP_PORTAL_WRITER"&&b.type==="plain_text"&&b.text));
  check(bindingFingerprint(bindings.filter(b=>b.name!=="MCP_BUILD"))===expected);
}

export async function sameAccessOwner({operator,target,bindings,mode,recheck}){
  check(reviewedBuild===candidate&&["--plan","--update","--verify","--rollback"].some(prefix=>mode===prefix+"-maintenance-owner"));
  const {api}=operator,root="/workers/scripts/"+target.worker;
  async function inspect(){
    await recheck();
    const retained=await api(root+"/versions/"+baseline.id);
    check(retained.id===baseline.id&&retained.resources?.script?.etag&&
      retained.resources.script_runtime?.compatibility_date==="2026-08-01");
    sameAccess(retained.resources.bindings,baseline.digest,fingerprint);
    const live=await deployedWorker(api,target);
    const digest=live.id===baseline.id?baseline.digest:candidate;
    sameAccess(live.bindings,digest,fingerprint);
    retainedSources(await api(root,{binary:true}),{"worker.mjs":digest});
    check(await deployedVersion(api,target)===live.id);
  }
  return releaseOwner({operator,target,bindings,baseline,recheck:inspect,mode:mode.replace("-maintenance-","-mcp-")});
}
