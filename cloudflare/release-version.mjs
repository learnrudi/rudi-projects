import {livePilotVersion,workerBody,verifyBindings} from "./deploy.mjs";
import {deployedWorker} from "./provision.mjs";

export async function stageVersion({operator:{api},root,config},source){
  const body=workerBody(config,source);
  const start=Date.now();
  console.log("Staging Worker version. Traffic remains on the existing version.");
  const {id}=await api(root+"/versions",{method:"POST",body});
  console.log("Worker upload completed in",Date.now()-start,"ms.");
  if(!id)throw Error("Missing staged version");
  const candidate=await api(root+"/versions/"+id);
  if(candidate.id!==id||candidate.resources?.script_runtime?.compatibility_date!==config.compatibility_date)
    throw Error("Staged version differs from the release");
  verifyBindings(candidate.resources.bindings,config.bindings);
  return id;
}

async function current(entry){
  return livePilotVersion(entry.operator.api,entry.target);
}

export async function requireVersion(entry,expected){
  if(await current(entry)!==expected)throw Error("Worker traffic changed during release");
}

export async function switchVersion(entry,from,to){
  await requireVersion(entry,from);
  const body={strategy:"percentage",versions:[{version_id:to,percentage:100}]};
  // The Owner guard must make the last read before the POST. A version
  // alone cannot tell whether traffic moved away and came back.
  if(entry.recovery)await entry.recovery.beforeSwitch(from,to);
  const receipt=await entry.operator.api(entry.root+"/deployments",{method:"POST",body});
  if(entry.recovery)entry.recovery.record(receipt,to);
  await requireVersion(entry,to);
}

async function workerTag({operator:{api},target,config},expected,bindings=config.bindings){
  const live=await deployedWorker(api,target);
  if(live.id!==expected)throw Error("Worker changed during verification");
  verifyBindings(live.bindings,bindings);
  return live.tag;
}

// Never replay a database snapshot during rollback. A user might have revoked
// access while the release was running. Never replace a third party's version.
export async function promote(entry,source,version,verify){
  const {operator:{api},root,previous,build,save}=entry;
  if(version===previous)throw Error("Expected a new version");
  try{
    await switchVersion(entry,previous,version);
    const code=await api(root,{binary:true});
    if(!Buffer.from(code).includes(Buffer.from(source)))throw Error("Released Worker source differs");
    const tag=await workerTag(entry,version);
    await verify(tag);
    if(entry.recovery)await entry.recovery.confirmPromotion(version);
    else await requireVersion(entry,version);
    save({build,workerTag:tag,releaseVersion:version,releaseSchema:entry.schema},previous);
  }catch(error){
    if(entry.recovery&&!entry.recovery.promoted())
      throw Error("Could not confirm our promotion. Inspect traffic and deployment history before retrying.",{cause:error});
    try{
      const active=await current(entry);
      if(active===version)await switchVersion(entry,version,previous);
      else if(active!==previous)throw Error("Unrecognized deployment");
      await requireVersion(entry,previous);
      const tag=await workerTag(entry,previous,entry.previousConfig?.bindings);
      if(tag!==entry.state.workerTag)throw Error("Previous version differs from its receipt");
      if(entry.afterRollback)await entry.afterRollback();
    }catch{
      throw Error("Release stopped. Could not confirm recovery. Inspect current traffic and receipts before retrying.",{cause:error});
    }
    throw Error("Previous Worker confirmed. "+error.message,{cause:error});
  }
}
