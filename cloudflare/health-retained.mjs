// Operator only. Keep the existing collector while moving the monitored
// Workspace web pair from #189 to the private address build (#174).
import {hash} from "./stage-candidate.mjs";
import {bindingFingerprint,retainedSources} from "./retained-release.mjs";

const worker="rudi-projects",root="/workers/scripts/"+worker;
const retained={
  version:"97729a16-69d1-462a-ba47-22f98cae80fc",
  bindings:"a2c8dd08f57657a06505f1ce170641dd7436ad2eeaa8e51c9c6b6e2764bb6046",
  release:"506a436cc641b3697467",
  base:"f0bde3d05a25031a1e5fcc0da4420d1ca3997d7ea47f6e55d36873d57cff968f",
  producer:"6daff4ccb93010fb9b49b90181dd1d51f257c0e5f67da1336f71b26c81ba899a"
};
const candidate={
  release:"7bc24f2d289dc3e72e5b",
  base:"0130a9081c1f6fe179900eeb55b04f3de3b578f5c3c6a17e17e316d43aa1499e",
  producer:"c1e67fc18ba002cb13e2208dd68626f862ccee1dfeeeeb34705a6cf4d9f9a68b",
  monitor:"94b339332a158fae25e2bac28026af9c5b0a7dd07d21644fad82b1e0c423b3d6"
};
const check=ok=>{if(!ok)throw Error("Retained web transition unavailable")};
const uuid=id=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const pair=p=>({"worker.mjs":p.base,"health-web.mjs":p.producer});

async function deployment(api,version){
  const {deployments:[live]}=await api(root+"/deployments?per_page=100");
  check(uuid(live?.id)&&live.versions?.length===1&&live.versions[0].percentage===100&&
    live.versions[0].version_id===version);
  return live.id;
}

// After an interrupted promotion the catalog may still serve the newer
// upload. Read the active bytes by version ID. Never run or republish them.
async function versionSources(api,item,expected){
  const info=await api("/workers/workers/"+worker);
  check(info.name===worker&&typeof info.id==="string"&&/^[a-f0-9]{32}$/.test(info.id));
  const data=await api("/workers/workers/"+info.id+"/versions/"+item.id+"?include=modules");
  check(data.id===item.id&&data.number===item.number&&data.main_module==="health-web.mjs"&&
    data.compatibility_date==="2026-08-01"&&bindingFingerprint(data.bindings)===expected.bindings&&
    Array.isArray(data.modules)&&data.modules.length===2);
  const result={};
  for(const [name,digest] of Object.entries(pair(expected))){
    const file=data.modules.find(m=>m.name===name);
    check(file?.content_type==="application/javascript+module"&&typeof file.content_base64==="string");
    const bytes=Buffer.from(file.content_base64,"base64");
    check(bytes.toString("base64")===file.content_base64&&hash(bytes)===digest);
    result[name]=bytes.toString();
  }
  return result;
}

// Only the active version or its one reviewed successor may head the
// catalog. Bind both reads and the action approval to the same IDs.
export async function readRetainedPair(api,base,prior,next){
  check(base.live&&base.workspaceActive&&base.releaseVersion===prior.version&&base.workerTag&&
    ["base","producer","release"].every(k=>base.webMonitor?.[k]===prior[k]));
  const start=await deployment(api,prior.version);
  const active=await api(root+"/versions/"+prior.version);
  check(active.id===prior.version&&Number.isSafeInteger(active.number)&&active.number>0&&
    active.resources?.script?.etag===base.workerTag&&
    active.resources.script_runtime?.compatibility_date==="2026-08-01"&&
    bindingFingerprint(active.resources.bindings)===prior.bindings);
  const latest=async()=>{
    const {items:[top,previous]}=await api(root+"/versions?per_page=100");
    check(uuid(top?.id)&&(top.id===active.id?top.number===active.number:
      top.number===active.number+1&&previous?.id===active.id&&previous.number===active.number));
    return top.id;
  };
  const upload=await latest();
  if(upload!==active.id){
    const staged=await api(root+"/versions/"+upload);
    check(staged.id===upload&&staged.number===active.number+1&&staged.resources?.script?.etag&&
      staged.resources.script_runtime?.compatibility_date==="2026-08-01"&&
      bindingFingerprint(staged.resources.bindings)===prior.bindings);
  }
  const catalog=retainedSources(await api(root,{binary:true}),pair(upload===active.id?prior:next));
  const sources=upload===active.id?catalog:await versionSources(api,active,prior);
  check(await latest()===upload&&await deployment(api,prior.version)===start);
  return {base:sources["worker.mjs"],producer:sources["health-web.mjs"],release:prior.release,
    retained:hash(JSON.stringify([start,active.id,base.workerTag,upload]))};
}

export async function retainedWeb(api,base,state,modules,recipient){
  check(modules.release===candidate.release&&["base","producer","monitor"].every(k=>hash(modules[k])===candidate[k]));
  check(state.scheduled===true&&["deliver","capture"].includes(state.mode)&&
    typeof recipient==="string"&&/^[a-f0-9]{32}$/.test(state.exerciseId)&&
    state.verifiedPair===hash(JSON.stringify([state.exerciseId,hash(recipient)])));
  return {...modules,...await readRetainedPair(api,base,retained,candidate)};
}

export async function confirmRetainedWeb(api,base,modules){
  const verified=await readRetainedPair(api,base,retained,candidate);
  check(verified.retained===modules.retained&&verified.base===modules.base&&
    verified.producer===modules.producer&&verified.release===modules.release&&hash(modules.monitor)===candidate.monitor);
}
