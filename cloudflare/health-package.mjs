// Local preparation only. No network client, deploy, credentials or scheduler.
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {build} from "esbuild";
import {workerBundle} from "./bundle.mjs";
import {hash} from "./stage-candidate.mjs";
import {opaqueHex,retentionMs} from "./monitor-events.mjs";
import {individualEmail} from "./project-email.mjs";
import {workspaceFrom} from "./invite-sender.mjs";
import {stampBuild} from "./release-fingerprint.mjs";

const web="rudi-projects",collector="rudi-workspace-health-web",bucket=collector+"-events";
const uuid=value=>typeof value==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const requireProof=value=>{if(!value)throw Error("Hold production monitoring for release review")};
const plain=(name,text)=>({type:"plain_text",name,text});
const service=(name,target,entrypoint)=>({type:"service",name,service:target,entrypoint});

async function compile(contents){
  const resolveDir=fileURLToPath(new URL(".",import.meta.url));
  const result=await build({stdin:{contents,resolveDir},absWorkingDir:resolveDir,
    external:["./worker.mjs","cloudflare:workers"],bundle:true,format:"esm",platform:"browser",
    target:"es2022",write:false});
  return result.outputFiles[0].text;
}

export async function healthModules(){
  const base=await workerBundle();
  const release=/var release = "([a-f0-9]{20})";/.exec(base)?.[1];
  requireProof(release&&stampBuild(base.replace(release,"__WORKSPACE_BUILD_DIGEST__"))===base);
  const producer=await compile(`
    import app from "./worker.mjs";
    import {WorkerEntrypoint} from "cloudflare:workers";
    import {webProducer,syntheticRead} from "./health-source.mjs";
    export class SyntheticRead extends WorkerEntrypoint {
      check(){return syntheticRead(this.env,"${release}")}
    }
    export default webProducer(app,"${release}");`);
  const monitor=await compile(`
    import {WorkerEntrypoint} from "cloudflare:workers";
    import {ingest,runHealth} from "./health-collector.mjs";
    export class Diagnostics extends WorkerEntrypoint {
      record(version,row){return ingest(this.env,version,row)}
    }
    export default {async scheduled(event,env){await runHealth(event,env)}};`);
  const bootstrap=await compile(`
    import {WorkerEntrypoint} from "cloudflare:workers";
    export class Diagnostics extends WorkerEntrypoint {record(){return false}}
    export default {async scheduled(){}};`);
  return {base,producer,monitor,release,bootstrap};
}

function reviewed(modules,approval,now){
  requireProof(approval.target===web&&approval.collector===collector&&approval.bucket===bucket&&
    opaqueHex(approval.deployment,32)&&Number.isSafeInteger(approval.expires)&&
    approval.expires>now&&approval.expires-now<=900000&&
    approval.base===hash(modules.base)&&approval.producer===hash(modules.producer)&&
    approval.monitor===hash(modules.monitor)&&opaqueHex(modules.release,20)&&
    modules.base.includes('var release = "'+modules.release+'";'));
}

function packageBody(config,entries){
  const body=new FormData();
  body.set("metadata",JSON.stringify(config));
  for(const [name,source] of Object.entries(entries))
    body.set(name,new Blob([source],{type:"application/javascript+module"}),name);
  return {config,body};
}

// Only the base publisher can attach this pair. Keep every prior binding.
export function sourceConfig(base){
  const bindings=base.bindings;
  const value=name=>bindings.find(b=>b.name===name)?.text;
  requireProof(base.main_module==="worker.mjs"&&value("CLIENT")==="rudi"&&
    value("HOST")==="rudi-projects.learnrudi.com"&&value("WORKSPACE_DOMAIN")==="learnrudi.com"&&
    value("WORKSPACE_AUD")&&value("WORKSPACE_AUD")!==value("ACCESS_AUD")&&
    !bindings.some(b=>/^(HEALTH_|STAGE_)/.test(b.name)));
  return {...base,main_module:"health-web.mjs",bindings:[...bindings,
    service("HEALTH_SINK",collector,"Diagnostics"),{type:"version_metadata",name:"HEALTH_VERSION"}]};
}

export function collectorPackage(modules,proof,approval,now=Date.now()){
  reviewed(modules,approval,now);
  const {mode,deployment,start,sourceVersion:version}=approval;
  requireProof(["capture","exercise","deliver"].includes(mode)&&uuid(version)&&proof.sourceVersion===version&&
    proof.webDigest===approval.producer&&proof.bucket===bucket&&proof.restricted===true&&
    proof.retentionSeconds===retentionMs/1000&&proof.providerReviewed===true&&proof.privateOnly===true&&
    Number.isSafeInteger(start)&&start>0&&start<=now);
  const policy={target:web,mode,deployment,start,version,release:modules.release};
  const bindings=[{type:"r2_bucket",name:"HEALTH_STORE",bucket_name:bucket},
    service("HEALTH_PROBE",web,"SyntheticRead")];
  if(mode!=="capture"){
    const {recipient,sendFrom}=approval;
    requireProof(individualEmail(recipient)&&recipient.endsWith("@learnrudi.com")&&
      recipient===proof.verifiedResponder&&recipient===proof.registeredAlternate&&
      proof.sender===workspaceFrom&&proof.senderReady===true&&proof.captureVerified===true&&
      approval.deliveryApproved===true&&Number.isSafeInteger(sendFrom)&&sendFrom>=now&&sendFrom<=approval.expires);
    Object.assign(policy,{recipient,recipientHash:hash(recipient),sendFrom});
    if(mode==="exercise"){
      requireProof(opaqueHex(approval.exerciseId,32)&&proof.exerciseUnused===true);
      Object.assign(policy,{exerciseId:approval.exerciseId,until:approval.expires});
    }else{
      requireProof(proof.pairVerified===true&&proof.inboxConfirmed===true&&
        proof.operationalApproval===true&&proof.verifiedRelease===modules.release);
    }
    bindings.push({name:"HEALTH_MAIL",type:"send_email",allowed_sender_addresses:[workspaceFrom],
      allowed_destination_addresses:[recipient]});
  }
  bindings.push(plain("HEALTH_POLICY",JSON.stringify(policy)));
  const config={main_module:"health.mjs",compatibility_date:"2026-08-01",observability:{enabled:false},bindings};
  return packageBody(config,{"health.mjs":modules.monitor});
}

export function verifyHealthBindings(actual,expected){
  requireProof(actual.length===expected.length&&new Set(actual.map(b=>b.name)).size===actual.length);
  for(const binding of expected){
    const found=actual.find(b=>b.name===binding.name);
    requireProof(found&&Object.keys(binding).every(k=>isDeepStrictEqual(found[k],binding[k]))&&
      !(found.type==="send_email"&&found.destination_address)&&
      !(found.type==="service"&&found.environment&&found.environment!=="production"));
  }
}
