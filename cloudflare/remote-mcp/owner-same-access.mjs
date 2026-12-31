// Maintenance of an already-enrolled writer. Never enroll, migrate or alter
// any binding except the exact reviewed release digest on this path.
import {ownerProof,rollbackSafe,stagedOwner} from "./owner-recovery.mjs";
import {bindingFingerprint} from "../retained-release.mjs";
import {reviewedBuild,releaseOwner} from "./owner-release.mjs";

const baseline={
  number:24,tag:"1d82387f44589263a2103629c8aae5ea0a5e9142e1ddbb65334d6192229736fd",
  id:"1a56af6a-cd94-482e-b8c8-1b43dacb55ce",
  digest:"f3abf82d6f7120f5eab8ad164def521b74bc625b5ef534e9f8505b6134a60c6a"
};
const candidate="f3f2b01e9393f84083afd8f29fa2a9079d304f9115c25d900a52a0ee72dc4f6d";
const pins={baseline,identity:"8984be9371441fb3d9a6d1dc35216d1271675cf67b112d08f6b3ba05cad70f53",
  original:"7add24d2-4fb6-4297-9edf-10c8e78e9c06",
  staged:{id:"dee0b2e1-457d-4aa7-bc56-96e8eab94fe2",digest:candidate,number:25,
    tag:"367824ebc0ec9a2f3ffc821efed32213772a0842cccd5f4557ddc4aad35e3e7d"}};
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
  const {api}=operator;
  const proof=()=>ownerProof(api,target,pins,(rows,digest)=>sameAccess(rows,digest,fingerprint));
  async function inspect(){
    await recheck();
    return proof();
  }
  async function beforeRollback(){
    const state=await inspect();
    check(state.live===pins.staged.id);
    await rollbackSafe(api,state.bindings);
  }
  // Resume only this verified inactive upload. Never stage another version.
  return releaseOwner({operator,target,bindings,baseline,recheck:inspect,
    recovery:{resume:config=>stagedOwner(proof,config,pins),beforeRollback},
    mode:mode.replace("-maintenance-","-mcp-")});
}
