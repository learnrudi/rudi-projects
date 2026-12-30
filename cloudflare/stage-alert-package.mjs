// Prepare a temporary two-module staging package. No upload, approval or traffic changes.
import {build} from "esbuild";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {workerBundle} from "./bundle.mjs";
import {configuration,target} from "./stage-state.mjs";
import {hash} from "./stage-candidate.mjs";
import {workspaceFrom} from "./invite-sender.mjs";

export async function alertModules(){
  const base=await workerBundle();
  const release=/var release = "([a-f0-9]{20})";/.exec(base)?.[1];
  if(!release)throw Error("Missing diagnostic fingerprint");
  const result=await build({
    absWorkingDir:fileURLToPath(new URL(".",import.meta.url)),
    stdin:{contents:'import workspace from "./worker.mjs"; import {rehearsal} from "./stage-alert.mjs"; export default rehearsal(workspace);',
      resolveDir:fileURLToPath(new URL(".",import.meta.url))},
    external:["./worker.mjs"],bundle:true,
    format:"esm",platform:"browser",target:"es2022",write:false
  });
  const entry=result.outputFiles[0].text;
  return {base,entry,release,digest:hash(base),entryDigest:hash(entry)};
}

// The approval must pin the exact primary owner, current version and both module hashes.
// Only the host operator supplies this input. No project data selects a recipient.
export function alertPackage(state,email,modules,approval,now=Date.now()){
  const {run,expires,recipient,mode}=approval;
  if(mode!=="capture"&&mode!=="email")throw Error("Review the staging drill mode");
  if(!state.verified||!state.run||!state.releaseVersion||!state.workerTag||
     !state.webOwner||state.webOwner.alternate!==recipient||approval.worker!==target.worker||
     state.sha!==approval.sha||!(/^[0-9a-f]{40}$/).test(state.sha)||
     state.releaseVersion!==approval.previous||state.build!==approval.digest||
     hash(modules.base)!==state.build||hash(modules.entry)!==approval.entryDigest||
     !modules.base.includes('var release = "'+modules.release+'";')||
     typeof run!=="string"||!/^[0-9a-f]{32}$/.test(run)||!Number.isSafeInteger(expires)||
     expires<=now||expires-now>900_000)throw Error("Review staging identity, version, recipient and window");
  const config=configuration(state,email,state.sha);
  config.main_module="stage-alert.mjs";
  config.bindings.push(
    {name:"STAGE_DRILL",type:"plain_text",text:JSON.stringify({mode,run,expires,release:modules.release,build:state.sha})});
  if(mode==="email")config.bindings.push(
    {name:"STAGE_DRILL_MAIL",type:"send_email",allowed_sender_addresses:[workspaceFrom],
      allowed_destination_addresses:[recipient]});
  const body=new FormData();
  body.set("metadata",JSON.stringify(config));
  for(const [name,source] of [["stage-alert.mjs",modules.entry],["worker.mjs",modules.base]])
    body.set(name,new Blob([source],{type:"application/javascript+module"}),name);
  return {config,body};
}

// Keep the ordinary invitation verifier unchanged. This temporary binding must be narrower.
export function checkAlertBindings(actual,expected){
  if(!Array.isArray(actual)||actual.length!==expected.length||
    new Set(actual.map(b=>b.name)).size!==actual.length)throw Error("Unexpected alert bindings");
  for(const binding of expected){
    const match=actual.find(b=>b.name===binding.name);
    if(!match||!Object.keys(binding).every(key=>isDeepStrictEqual(binding[key],match[key]))||
      binding.type==="send_email"&&match.destination_address)
      throw Error("Staging alert binding differs from review");
  }
}
