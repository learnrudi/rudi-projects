// Operator-side only. Use one trusted, signed staging fetch. Never read
// arbitrary probe data from an application, command line or browser form.
import {sampleOrigin} from "./sandbox.mjs";
import {failure,probe,normalize,opaqueHex,reorderMs} from "./monitor-events.mjs";
import {openMonitor} from "./monitor-store.mjs";

const endpoint=sampleOrigin+"/workspace/monitor-drill";
const requireCheck=ok=>{if(!ok)throw Error("Staging evidence incomplete. Hold for review without replay.")};

function validate(data,expected,now){
  const {run,build,release}=expected;
  requireCheck(data?.phase==="captured"&&data.run===run&&data.build===build&&data.release===release&&
    Object.keys(data).length===5&&Array.isArray(data.events)&&data.events.length===6);
  let previous=now-reorderMs;
  const seen=new Set();
  for(const [index,row] of data.events.entries()){
    const failed=index<4;
    const event=normalize(row,failed?failure:probe);
    requireCheck(event&&Object.keys(row).length===7&&event.service==="workspace"&&
      event.route==="workspace-api"&&event.release===release&&event.status===(failed?503:200)&&
      event.time>previous&&event.time<=now&&!seen.has(event.reference));
    seen.add(event.reference);
    previous=event.time;
  }
}

// The caller verifies the release and Access identity first. The Worker
// independently checks the signed primary owner and both successful reads.
export async function collectStaging(directory,expected,signedFetch){
  const {run,build,release,expires,mode}=expected;
  requireCheck(mode==="capture"&&opaqueHex(run,32)&&opaqueHex(build,40)&&opaqueHex(release,20)&&
    Number.isSafeInteger(expires)&&expires>Date.now()&&expires<=Date.now()+900_000);
  const store=openMonitor(directory,run);
  try{
    const response=await signedFetch(endpoint,{method:"POST",cache:"no-store",redirect:"error",
      headers:{Origin:sampleOrigin,"X-Workspace-Drill":run},signal:AbortSignal.timeout(25_000)});
    requireCheck(response.status===200&&!response.redirected&&(!response.url||response.url===endpoint)&&
      response.headers.get("Content-Type")?.startsWith("application/json")&&
      response.headers.get("Cache-Control")==="no-store");
    const data=await response.json();
    const now=Date.now();
    requireCheck(now<expires);
    validate(data,expected,now);
    store.recordStagingBatch(data.events);
    return {failures:4,probes:2,readyAt:data.events.at(-1).time+reorderMs};
  }catch{
    // No raw responses, request metadata, signed headers or provider failures.
    throw Error("Staging evidence incomplete. Hold for review without replay.");
  }finally{store.close()}
}
