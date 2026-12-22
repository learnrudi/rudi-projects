import {pilot} from "./account.mjs";
import {fileHost} from "./library-shares.mjs";

// Only this one hostname may serve anonymous downloads. Keep the R2 bucket
// unbound and leave all Access applications on the editor hostname untouched.
async function findDomain(api,zoneId,id){
  const matches=(await api("/workers/domains")).filter(row=>row.hostname===fileHost);
  if(!id&&!matches.length)return null;
  const [domain]=matches;
  if(matches.length!==1||!domain.id||id&&domain.id!==id||domain.service!==pilot.worker||
    domain.zone_id!==zoneId||domain.environment!=="production"||domain.enabled===false||domain.previews_enabled)
    throw Error("Unexpected file sharing hostname or Worker");
  return domain;
}

async function checkRoutes(api,zoneId){
  const routes=await api("/zones/"+zoneId+"/workers/routes");
  for(const {pattern} of routes){
    const host=pattern.toLowerCase().replace(/^https?:\/\//,"").split("/")[0];
    if(host===fileHost||host.startsWith("*")&&fileHost.endsWith(host.slice(1)))
      throw Error("A Worker route already covers the file hostname");
  }
}

async function probeFiles(request){
  for(const [path,status] of [["/s",200],["/workspace",404],["/projects/"+pilot.slug,404]]){
    const response=await request("https://"+fileHost+path,{redirect:"manual",signal:AbortSignal.timeout(10000)});
    if(response.status!==status||path==="/s"&&response.headers.get("X-Rudi-Files")!=="1")
      throw Error("File hostname is not ready. Check DNS, TLS and routing before retrying.");
  }
}

export async function verifyFileDomain(api,zoneId,id,request=fetch){
  await checkRoutes(api,zoneId);
  if(!id||!await findDomain(api,zoneId,id))throw Error("Missing file hostname");
  await probeFiles(request);
}

// Explicit setup only. An interrupted attempt can resume solely against the
// correct existing production Worker. No replace-state or DNS takeover.
export async function enableFileDomain(api,zoneId,run,request=fetch){
  const [config]=await run("SELECT domain_id FROM library_delivery WHERE singleton=1");
  const [guard]=await run("SELECT name FROM sqlite_master WHERE type='trigger' AND name='retire_library_shares'");
  if(!guard)throw Error("Publish the Library schema first");
  await checkRoutes(api,zoneId);
  let domain=await findDomain(api,zoneId,config?.domain_id);
  if(!domain){
    const origin={hostname:fileHost,zone_id:zoneId,enabled:true,previews_enabled:false};
    const root="/workers/scripts/"+pilot.worker;
    const plan=await api(root+"/domains/changeset?replace_state=false",{method:"POST",body:[origin]});
    if(plan.conflicting.length||plan.removed.length||plan.updated.length||
       plan.added.length!==1||plan.added[0].hostname!==fileHost)
      throw Error("Existing DNS or hostname conflict. File sharing remains off.");
    domain=await api("/workers/domains",{method:"PUT",body:{...origin,service:pilot.worker,environment:"production",
      override_existing_origin:false,override_existing_dns_record:false}});
  }
  await verifyFileDomain(api,zoneId,domain.id,request);
  if(!config)await run("INSERT INTO library_delivery(singleton,domain_id) VALUES(1,?)",[domain.id]);
  const [saved]=await run("SELECT domain_id FROM library_delivery WHERE singleton=1");
  if(saved?.domain_id!==domain.id)throw Error("Unable to confirm the file hostname");
}
