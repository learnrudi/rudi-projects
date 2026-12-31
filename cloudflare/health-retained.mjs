// One reviewed monitored transition. The new bundle must still pass the
// normal clean-main and staging gates. Only the web pair can be retained.
import {deployedWorker,deployedVersion} from "./provision.mjs";
import {hash} from "./stage-candidate.mjs";
import {bindingFingerprint,retainedSources} from "./retained-release.mjs";

const web={worker:"rudi-projects"};
const retained={
  version:"60c09eeb-e1cc-4699-9441-bfa682252454",
  bindings:"a2c8dd08f57657a06505f1ce170641dd7436ad2eeaa8e51c9c6b6e2764bb6046",
  release:"046628f342d286722117",
  base:"4c361c3d8d3352ca246df81363245ade5311950d2ea6d0ce7cce791eaf609468",
  producer:"334213568251f8d5a43c6fce6a2b90182b60598bda1e3cded53667a02aa3e77a"
};
const check=ok=>{if(!ok)throw Error("Retained web transition unavailable")};

export async function retainedWeb(api,base,state,modules,recipient){
  check(hash(modules.base)==="9529cdf1f90fcb7d8ab916890aee928ab03b214794423e662bbf8be5dcabd8ae"&&
    hash(modules.producer)==="664fe8c760140dc7e831a06bb513504721fe5ec64c0fd18c22d91c90afffdbdf"&&
    hash(modules.monitor)==="c175e2ea5d853c043d0d62e76bf004636281f33a1c2984d10df3a2612b3b64c6");
  check(state.scheduled===true&&["deliver","capture"].includes(state.mode)&&
    typeof recipient==="string"&&/^[a-f0-9]{32}$/.test(state.exerciseId)&&
    state.verifiedPair===hash(JSON.stringify([state.exerciseId,hash(recipient)])));
  const live=await deployedWorker(api,web);
  check(base.live&&base.workspaceActive&&base.releaseVersion===retained.version&&
    live.id===retained.version&&live.tag===base.workerTag&&bindingFingerprint(live.bindings)===retained.bindings&&
    ["base","producer","release"].every(k=>base.webMonitor?.[k]===retained[k]));
  const sources=retainedSources(await api("/workers/scripts/"+web.worker,{binary:true}),
    {"worker.mjs":retained.base,"health-web.mjs":retained.producer});
  check(await deployedVersion(api,web)===live.id);
  return {...modules,base:sources["worker.mjs"],producer:sources["health-web.mjs"],release:retained.release};
}
