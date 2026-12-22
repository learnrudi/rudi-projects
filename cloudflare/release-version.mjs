import {livePilotVersion,workerBody,verifyBindings} from "./deploy.mjs";

export async function stageVersion({operator:{api},root,config},source){
  const body=workerBody(config,source);
  const {id}=await api(root+"/versions",{method:"POST",body});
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

async function switchVersion(entry,from,to){
  await requireVersion(entry,from);
  const body={strategy:"percentage",versions:[{version_id:to,percentage:100}]};
  await entry.operator.api(entry.root+"/deployments",{method:"POST",body});
  await requireVersion(entry,to);
}

async function workerTag({operator:{api},target}){
  const worker=(await api("/workers/scripts")).find(w=>w.id===target.worker);
  if(!worker?.etag)throw Error("Missing Worker tag");
  return worker.etag;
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
    const tag=await workerTag(entry);
    await verify(tag);
    await requireVersion(entry,version);
    save({build,workerTag:tag,releaseVersion:version,releaseSchema:entry.schema},previous);
  }catch(error){
    try{
      const active=await current(entry);
      if(active===version)await switchVersion(entry,version,previous);
      else if(active!==previous)throw Error("Unrecognized deployment");
      await requireVersion(entry,previous);
      const tag=await workerTag(entry);
      if(tag!==entry.state.workerTag)save({workerTag:tag,releaseVersion:previous});
    }catch{
      throw Error("Release stopped. Could not confirm recovery. Inspect current traffic and receipts before retrying.",{cause:error});
    }
    throw Error("Previous Worker confirmed. "+error.message,{cause:error});
  }
}
