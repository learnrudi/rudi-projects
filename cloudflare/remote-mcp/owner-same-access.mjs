// Maintenance of an already-enrolled writer. Never enroll, migrate or alter
// any binding except the exact reviewed release digest on this path.
import {ownerProof,ownerRecovery} from "./owner-recovery.mjs";
import {bindingFingerprint} from "../retained-release.mjs";
import {reviewedBuild,releaseOwner} from "./owner-release.mjs";

const baseline={
  number:25,tag:"367824ebc0ec9a2f3ffc821efed32213772a0842cccd5f4557ddc4aad35e3e7d",
  id:"dee0b2e1-457d-4aa7-bc56-96e8eab94fe2",
  digest:"f3f2b01e9393f84083afd8f29fa2a9079d304f9115c25d900a52a0ee72dc4f6d"
};
const candidate="d85c07018941266abd70b4955dde84dee59819e84fbbcb2540347f27d5003463";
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

const pins={baseline,candidate,identity:"8984be9371441fb3d9a6d1dc35216d1271675cf67b112d08f6b3ba05cad70f53",
  original:"44ec8a4b-58fc-4c2b-9e39-3eac3851a175"};

export async function sameAccessOwner({operator,target,bindings,mode,recheck,resumeId}){
  const resume=mode==="--resume-maintenance-owner";
  check(reviewedBuild===candidate&&["--plan","--update","--verify","--rollback","--resume"].some(prefix=>mode===prefix+"-maintenance-owner"));
  check(resume?typeof resumeId==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(resumeId):resumeId===undefined);
  const recovery=ownerRecovery(async()=>{
    await recheck();
    return ownerProof(operator.api,target,pins,(rows,digest)=>sameAccess(rows,digest,fingerprint));
  },resumeId);
  const initial=await recovery.verify();
  if(resume)check(initial.depth===0&&initial.staged?.id===resumeId);
  if(mode==="--plan-maintenance-owner"&&initial.staged&&initial.depth===0)
    console.log("Verified inactive Owner upload.",{id:initial.staged.id,digest:candidate});
  return releaseOwner({operator,target,bindings,baseline,recovery,recheck:recovery.verify,
    mode:resume?"--update-mcp-owner":mode.replace("-maintenance-","-mcp-")});
}
