// The script catalog serves the latest upload even when traffic has not
// moved. Check each version through both provider APIs and fail on drift.
import {hash} from "../stage-candidate.mjs";
import {retainedSources} from "../retained-release.mjs";

function check(ok){
  if(!ok)throw Error("Owner recovery proof failed. Keep planning writes paused.");
}

async function versionProof(api,root,worker,version,access){
  const {id,number,tag,digest}=version;
  const [record,value]=await Promise.all([
    api(root+"/versions/"+id),api("/workers/workers/"+worker+"/versions/"+id+"?include=modules")
  ]);
  const etag=record.resources?.script?.etag;
  check(record.id===id&&value.id===id&&record.number===number&&value.number===number&&
    typeof etag==="string"&&etag.length>0&&(tag===undefined||etag===tag)&&
    record.resources.script_runtime?.compatibility_date==="2026-08-01"&&
    value.compatibility_date==="2026-08-01"&&value.main_module==="worker.mjs"&&value.modules?.length===1);
  const file=value.modules[0];
  check(file.name===value.main_module&&file.content_type==="application/javascript+module"&&
    typeof file.content_base64==="string"&&file.content_base64.length>0);
  const bytes=Buffer.from(file.content_base64,"base64");
  check(bytes.toString("base64")===file.content_base64&&hash(bytes)===digest);
  access(record.resources.bindings,digest);
  access(value.bindings,digest);
  return etag;
}

// Start at the reviewed v25 deployment. Only one promotion and one return
// are possible. Even a return to the same version consumes this transition.
function history(rows,pins,staged){
  const depth=rows.findIndex(d=>d.id===pins.original);
  check(depth>=0&&depth<=2&&(!depth||staged));
  const ids=new Set();
  for(let i=0;i<=depth;i++){
    const {id,versions}=rows[depth-i];
    check(typeof id==="string"&&id.length>0&&!ids.has(id));
    ids.add(id);
    check(versions?.length===1&&versions[0].percentage===100&&
      versions[0].version_id===(i===1?staged:pins.baseline).id);
  }
  return {depth,live:rows[0].versions[0].version_id,chain:[...ids]};
}

export async function ownerProof(api,target,pins,access){
  const {baseline,candidate}=pins,root="/workers/scripts/"+target.worker;
  const identity=async()=>{
    const worker=await api("/workers/workers/"+target.worker);
    check(worker.name===target.worker&&hash(worker.id)===pins.identity);
    return worker.id;
  };
  const worker=await identity();
  const latest=async()=>{
    const {items}=await api(root+"/versions?per_page=100");
    const first=items?.[0];
    if(first?.id===baseline.id&&first.number===baseline.number)return null;
    check(first?.number===baseline.number+1&&items[1]?.id===baseline.id&&
      items[1].number===baseline.number&&first.id!==baseline.id&&
      typeof first.id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(first.id));
    return {id:first.id,number:first.number,digest:candidate};
  };
  const staged=await latest();
  const traffic=async()=>history((await api(root+"/deployments?per_page=100")).deployments,pins,staged);
  const start=await traffic();
  const [,tag,bytes]=await Promise.all([versionProof(api,root,worker,baseline,access),
    staged&&versionProof(api,root,worker,staged,access),api(root,{binary:true})]);
  // This endpoint describes the upload catalog, never the traffic target.
  retainedSources(bytes,{"worker.mjs":(staged??baseline).digest});
  check(await identity()===worker&&(await latest())?.id===staged?.id);
  const end=await traffic();
  check(end.depth===start.depth&&start.chain.every((id,i)=>end.chain[i]===id));
  return {...start,baseline:baseline.id,staged:staged&&{...staged,tag}};
}

// A lost upload response can be recovered only by an explicit resume of the
// verified ID. A normal update never adopts someone else's inactive upload.
export function ownerRecovery(inspect,resumeId){
  let selected,tag,observed=[],promoted=false;
  async function verify(){
    const state=await inspect();
    // Later reads may extend the deployment chain, never truncate or
    // substitute it, even if the same version is again serving traffic.
    check(observed.every((id,i)=>state.chain[i]===id));
    observed=state.chain;
    if(selected!==undefined)check(state.staged?.id===selected&&(!tag||tag===state.staged.tag));
    if(state.staged){
      selected=state.staged.id;
      tag=state.staged.tag;
    }
    return state;
  }
  return {
    verify,
    async confirm(start,id,restored){
      const end=await verify();
      check(start.live===id&&end.live===id&&start.depth===end.depth&&(!restored||end.depth===2));
    },
    async stage(upload){
      const {depth,staged}=await verify();
      check(depth===0);
      if(resumeId!==undefined){
        check(staged&&resumeId===staged.id);
        return staged.id;
      }
      if(staged)throw Error("Inactive Owner upload. Review its version ID and explicitly resume.");
      selected=await upload();
      check(typeof selected==="string"&&selected.length>0);
      return selected;
    },
    async beforeSwitch(from,to){
      const {depth,live,baseline,staged}=await verify();
      check(live===from&&(
        depth===0&&from===baseline&&staged?.id===to||
        depth===1&&from===selected&&to===baseline));
    },
    // Bind the next read to the actual deployment returned by our POST.
    // An ambiguous response must never authorize a compensating write.
    record(receipt,to){
      const {id,versions}=receipt??{};
      check(typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)&&
        !observed.includes(id)&&versions?.length===1&&versions[0].percentage===100&&versions[0].version_id===to);
      observed=[...observed,id];
      if(to===selected)promoted=true;
    },
    async confirmPromotion(id){
      // verify() requires the deployment ID recorded from our POST.
      const {depth,live}=await verify();
      check(promoted&&depth===1&&live===id);
    },
    promoted:()=>promoted
  };
}
