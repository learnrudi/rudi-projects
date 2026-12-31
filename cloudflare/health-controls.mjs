// RUDI release operator only. The ordinary publisher owns the web Worker.
// These mutations are confined to the dedicated collector and its bucket.
import {privateWorker,interrupted} from "./health-recovery.mjs";
import {confirmRetainedWeb} from "./health-retained.mjs";
import {verifyWebModules} from "./monitored-release.mjs";
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual as same} from "node:util";
import {deployedWorker,deployedVersion} from "./provision.mjs";
import {hash} from "./stage-candidate.mjs";
import {workspaceFrom,verifySender} from "./invite-sender.mjs";
import {collectorPackage,verifyHealthBindings} from "./health-package.mjs";
import {opaqueHex,retentionMs} from "./monitor-events.mjs";
import {diagnostics} from "./health-coverage.mjs";

export const worker="rudi-workspace-health-web",bucket=worker+"-events";
const dest={worker},web={worker:"rudi-projects"};
const path="/workers/scripts/"+worker,files="/r2/buckets/"+bucket;
const schedule=path+"/schedules",lifecycle=files+"/lifecycle";
const cadence="* * * * *";
const prefix=id=>"health/v1/"+id+"/";
const expiry=id=>({id:"workspace-health-seven-days",enabled:true,conditions:{prefix:prefix(id)},
  deleteObjectsTransition:{condition:{type:"Age",maxAge:604800}}});
export const requireHealth=ok=>{if(!ok)throw Error("Monitoring proof incomplete. Hold for Release Review.")};
const fresh=()=>randomUUID().replaceAll("-","");
const getOptional=async fn=>{try{return await fn()}catch(e){if(e.status===404)return null;throw e}};
const scheduleOf=async api=>(await api(schedule)).schedules.map(s=>s.cron);
const sameVersion=async(api,id)=>requireHealth(await deployedVersion(api,dest)===id);

function bootstrapBody(modules){
  const config={main_module:"health.mjs",compatibility_date:"2026-08-01",bindings:[],observability:{enabled:false}};
  const body=new FormData();
  body.set("metadata",JSON.stringify(config));
  body.set("health.mjs",new Blob([modules.bootstrap],{type:"application/javascript+module"}),"health.mjs");
  return {config,body};
}

async function privateBucket(api,state,setup=false){
  const data=await api(files);
  requireHealth(data.name===bucket&&data.creation_date===state.created&&!!state.created);
  requireHealth((await api(files+"/domains/managed")).enabled===false&&
    (await api(files+"/domains/custom")).domains.length===0);
  const {rules}=await api(lifecycle);
  const rule=expiry(state.deployment);
  if(setup&&!rules.some(r=>same(r,rule))){
    requireHealth(rules.every(r=>r.abortMultipartUploadsTransition&&!r.deleteObjectsTransition&&
      !r.storageClassTransitions?.length)&&same((await api(lifecycle)).rules,rules));
    await api(lifecycle,{method:"PUT",body:{rules:[...rules,rule]}});
    requireHealth(same((await api(lifecycle)).rules,[...rules,rule]));
  }else requireHealth(rules.some(r=>same(r,rule))&&
    rules.every(r=>same(r,rule)||(!r.deleteObjectsTransition&&!r.storageClassTransitions?.length)));
}

const bindingHash=bindings=>hash(JSON.stringify(bindings.map(b=>Object.entries(b).sort())
  .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))));
async function installed(api,state){
  requireHealth(opaqueHex(state.deployment,32)&&state.version&&state.tag);
  const live=await deployedWorker(api,dest);
  requireHealth(live.id===state.version&&live.tag===state.tag);
  const binding=live.bindings.find(b=>b.name==="HEALTH_POLICY");
  requireHealth(bindingHash(live.bindings)===state.bindings);
  if(binding){
    const p=JSON.parse(binding.text);
    requireHealth(p.deployment===state.deployment&&p.mode===state.mode);
  }else requireHealth(state.mode==="bootstrap"&&!live.bindings.length);
  await privateWorker(api,worker);
  await privateBucket(api,state);
  requireHealth(same(await scheduleOf(api),state.scheduled?[cadence]:[]));
}

async function verifyCode(api,id,config,source){
  const live=await deployedWorker(api,dest);
  requireHealth(live.id===id&&Buffer.from(await api(path,{binary:true})).includes(Buffer.from(source)));
  verifyHealthBindings(live.bindings,config.bindings);
  await privateWorker(api,worker);
  await sameVersion(api,id);
  return {version:id,tag:live.tag,bindings:bindingHash(live.bindings)};
}

async function bootstrap(api,record,modules,now){
  const {state,save}=record;
  requireHealth(!state.version&&!await getOptional(()=>api(path+"/settings")));
  if(!state.created){
    requireHealth(!await getOptional(()=>api(files)));
    const created=await api("/r2/buckets",{method:"POST",body:{name:bucket}});
    requireHealth(created.name===bucket&&created.creation_date);
    save({deployment:fresh(),created:created.creation_date,start:now});
  }
  await privateBucket(api,state,true);
  const {body,config}=bootstrapBody(modules);
  requireHealth(!await getOptional(()=>api(path+"/settings")));
  const first=await api(path,{method:"PUT",body});
  requireHealth(first.id===worker&&first.etag);
  await api(path+"/subdomain",{method:"POST",body:{enabled:false,previews_enabled:false}});
  const active=await deployedWorker(api,dest);
  requireHealth(active.tag===first.etag&&same(await scheduleOf(api),[]));
  save({...await verifyCode(api,active.id,config,modules.bootstrap),mode:"bootstrap",scheduled:false});
  await installed(api,state);
}

export async function recoveryProof(context,now=Date.now()){
  const {operator:{api},record:{state},base}=context;
  const source=await deployedWorker(api,web);
  requireHealth(base.live&&base.workspaceActive&&!base.webMonitor&&source.id===base.releaseVersion&&
    source.tag===base.workerTag&&!source.bindings.some(b=>b.name.startsWith("HEALTH_")));
  await privateBucket(api,state);
  const proof=await interrupted(context,worker,bucket,now);
  await sameVersion(api,proof.version);
  return proof;
}

async function recover(context,now){
  const {operator:{api},record,approval}=context;
  const proof=await recoveryProof(context,now);
  requireHealth(approval.recovery===proof.recovery&&approval.reconcileOnly===true);
  const patch={version:proof.version,tag:proof.tag,bindings:bindingHash([]),mode:"bootstrap",scheduled:false};
  await installed(api,{...record.state,...patch});
  requireHealth(same(proof,await recoveryProof(context,now)));
  record.save(patch);
}

// Source activation still requires the canonical publisher's base receipt.
async function webProof(api,base,modules){
  const live=await deployedWorker(api,web);
  requireHealth(base.live&&base.workspaceActive&&base.releaseVersion===live.id&&base.workerTag===live.tag);
  const extra=live.bindings.filter(b=>b.name.startsWith("HEALTH_"));
  verifyHealthBindings(extra,[{type:"service",name:"HEALTH_SINK",service:worker,entrypoint:"Diagnostics"},
    {type:"version_metadata",name:"HEALTH_VERSION"}]);
  requireHealth(base.webMonitor?.base===hash(modules.base)&&base.webMonitor.producer===hash(modules.producer)&&
    base.webMonitor.release===modules.release);
  if(modules.retained)await confirmRetainedWeb(api,base,modules);
  else{
    verifyWebModules(await api("/workers/scripts/"+web.worker,{binary:true}),modules.base,modules.producer);
    requireHealth((await deployedVersion(api,web))===live.id);
  }
  return live.id;
}

const getObject=(api,state,key)=>getOptional(async()=>new TextDecoder().decode(
  await api(files+"/objects/"+encodeURIComponent(prefix(state.deployment)+key),{binary:true})));

async function pair(api,state){
  const raw=await getObject(api,state,"exercise");
  if(!raw)return "absent";
  const {time,id,release}=JSON.parse(raw);
  if(!state.exerciseId||state.exerciseId!==id||!Number.isSafeInteger(time)||release!==state.exerciseRelease)return "held";
  const incident=hash([state.deployment,"workspace","workspace-api",id].join(":"));
  const a=await getObject(api,state,"receipts/"+(time-1)+"-"+incident+"-alert-accepted");
  const b=await getObject(api,state,"receipts/"+time+"-"+incident+"-recovered-accepted");
  return opaqueHex(a,64)&&opaqueHex(b,64)&&a!==b?"acknowledged":"held";
}

export async function evidence(api,state,now){
  const raw=await getObject(api,state,"current");
  const c=raw&&JSON.parse(raw);
  const fresh=!!c&&Number.isSafeInteger(c.tick)&&c.tick<=now&&now-c.tick<150000;
  const current=!!state.sourceVersion&&await deployedVersion(api,web)===state.sourceVersion;
  const ready=fresh&&current&&state.scheduled&&c.deployment===state.deployment&&c.version===state.sourceVersion&&
    c.release===state.release&&c.health==="healthy"&&c.healthyCount===2&&
    c.mode===state.mode&&c.missed===0&&!c.gaps&&!c.active?.monitoring&&!c.held?.length;
  return {fresh,ready,current,scheduled:state.scheduled,release:c?.release??null,version:c?.version??null,
    health:c?.health??"missing",latest:fresh?c.tick:null,gaps:c?.gaps??null,
    missed:c?.missed??null,open:c?.streams?.filter(([,s])=>s.open).length??null,
    coverageOpen:!!c?.active?.monitoring,diagnostics:diagnostics(c?.diagnostics,now-retentionMs),
    held:c?.held?.length??null,pair:await pair(api,state)};
}

// The same version can be deployed again while checking the web modules.
// Bind the plan, each switch and the saved receipt to the deployment itself.
function allocation(row,version){
  requireHealth(typeof row?.id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.id)&&
    row.versions?.length===1&&row.versions[0].version_id===version&&row.versions[0].percentage===100);
  return row.id;
}

const traffic=path+"/deployments?per_page=100";
class CollectorConflict extends Error {}

function checkDeployment({deployments:[live,prior]},version,expected,parent){
  const id=allocation(live,version);
  requireHealth(expected===undefined||id===expected);
  if(parent)requireHealth(allocation(prior,parent.version)===parent.id&&id!==parent.id);
  return id;
}

export async function collectorDeployment(api,version,expected,parent){
  return checkDeployment(await api(traffic),version,expected,parent);
}

function guardCollector(api,version,expected,parent){
  // Check every traffic observation made by deployedWorker and sameVersion.
  // Once ownership is uncertain, a stale second read cannot restore it.
  return async(resource,options)=>{
    if(resource!==traffic)return api(resource,options);
    try{
      const result=await api(resource,options);
      checkDeployment(result,version,expected,parent);
      return result;
    }catch(cause){
      throw new CollectorConflict("Collector deployment changed or unverified. Hold for Release Review.",{cause});
    }
  };
}

async function publishCollector({operator:{api},record,base,modules,plannedCollector},upload,source,patch){
  const checkWeb=async()=>{
    if(!patch.sourceVersion)return;
    if(modules.retained)await confirmRetainedWeb(api,base,modules);
    else requireHealth(await deployedVersion(api,web)===patch.sourceVersion);
  };
  const {state,save}=record;
  const previous=state.version;
  const original=await collectorDeployment(api,previous,plannedCollector);
  const {id}=await api(path+"/versions",{method:"POST",body:upload.body});
  requireHealth(id&&id!==previous);
  const candidate=await api(path+"/versions/"+id);
  requireHealth(candidate.id===id&&candidate.resources.script_runtime?.compatibility_date===upload.config.compatibility_date);
  verifyHealthBindings(candidate.resources.bindings,upload.config.bindings);
  const switchTo=version_id=>api(path+"/deployments",{method:"POST",
    body:{strategy:"percentage",versions:[{version_id,percentage:100}]}});
  await checkWeb();
  await collectorDeployment(api,previous,original);
  // An uncertain POST cannot authorize a compensating write.
  const promoted=allocation(await switchTo(id),id);
  const parent={version:previous,id:original};
  const confirm=()=>collectorDeployment(api,id,promoted,parent);
  const checkedApi=guardCollector(api,id,promoted,parent);
  await confirm();
  let pending;
  try{
    const current=await verifyCode(checkedApi,id,upload.config,source);
    pending={...patch,...current,previous};
    await installed(checkedApi,{...state,...pending});
    await checkWeb();
  }catch(error){
    if(error instanceof CollectorConflict)throw error;
    await confirm();
    const restored=allocation(await switchTo(previous),previous);
    requireHealth(restored!==original);
    await collectorDeployment(api,previous,restored,{version:id,id:promoted});
    throw Error("Collector release stopped. Check receipts before retrying.");
  }
  // The atomic rename can succeed even if receipt readback fails. Never
  // change traffic in response to an uncertain persistence outcome.
  await confirm();
  try{save(pending)}
  catch{throw Error("Collector receipt uncertain. Reconcile traffic and local state before retrying.")}
}

async function mailCheck(api,operator,base,recipient){
  requireHealth(operator.email&&base.live&&typeof recipient==="string"&&recipient!==operator.email&&
    recipient.endsWith("@learnrudi.com"));
  const zones=(await api("/zones?name=learnrudi.com")).filter(z=>z.name==="learnrudi.com"&&z.account?.id===operator.account);
  requireHealth(zones.length===1);
  await verifySender(api,zones[0].id);
}

async function configure(context,mode,now){
  const {operator,base,record,modules,recipient,approval}=context;
  const {state}=record,{api}=operator;
  requireHealth(approval.providerReviewed===true);
  const sourceVersion=await webProof(api,base,modules);
  const proof={sourceVersion,webDigest:hash(modules.producer),bucket,restricted:true,
    retentionSeconds:604800,providerReviewed:true,privateOnly:true};
  const request={target:web.worker,collector:worker,bucket,mode,sourceVersion,deployment:state.deployment,
    start:state.start,base:hash(modules.base),producer:hash(modules.producer),monitor:hash(modules.monitor),
    expires:now+900000};
  const patch={mode,sourceVersion,release:modules.release};
  if(mode!=="capture"){
    const observed=await evidence(api,state,now);
    requireHealth(state.scheduled&&state.sourceVersion===sourceVersion&&state.release===modules.release&&
      observed.ready&&approval.deliveryApproved===true&&approval.recipientHash===hash(recipient));
    await mailCheck(api,operator,base,recipient);
    Object.assign(proof,{verifiedResponder:recipient,registeredAlternate:context.registeredAlternate,
      sender:workspaceFrom,senderReady:true,captureVerified:true});
    Object.assign(request,{recipient,deliveryApproved:true,sendFrom:now});
    if(mode==="exercise"){
      requireHealth(!state.exerciseId&&observed.pair==="absent"&&state.mode==="capture");
      request.exerciseId=fresh();
      proof.exerciseUnused=true;
      patch.exerciseId=request.exerciseId;
      patch.exerciseRelease=modules.release;
      // Never automatically issue a second test after an uncertain publication.
      record.save({exerciseId:patch.exerciseId,exerciseRelease:patch.exerciseRelease});
    }else{
      const verified=hash(JSON.stringify([state.exerciseId,hash(recipient)]));
      const confirmed=state.mode==="exercise"&&observed.pair==="acknowledged"&&
        state.exerciseRelease===modules.release&&approval.inboxExercise===state.exerciseId&&
        approval.alertReceived===true&&approval.recoveryReceived===true;
      const resumed=state.mode==="capture"&&opaqueHex(state.exerciseId,32)&&
        state.verifiedPair===verified&&approval.resumeVerifiedPair===true;
      requireHealth((confirmed||resumed)&&approval.operationalApproval===true);
      Object.assign(proof,{pairVerified:true,inboxConfirmed:true,operationalApproval:true,verifiedRelease:modules.release});
      patch.verifiedPair=verified;
    }
  }
  const upload=collectorPackage(modules,proof,request,now);
  await publishCollector(context,upload,modules.monitor,patch);
}

export async function operate(context,action,now=Date.now()){
  const {operator,record,modules}=context;
  const {state,save}=record,{api}=operator;
  if(action==="recover")return recover(context,now);
  if(action==="bootstrap")return bootstrap(api,record,modules,now);
  if(action==="stop"){
    // An emergency stop cannot repair or adopt an unfamiliar trigger.
    await sameVersion(api,state.version);
    requireHealth(state.scheduled&&same(await scheduleOf(api),[cadence]));
    await api(schedule,{method:"PUT",body:[]});
    requireHealth(same(await scheduleOf(api),[]));
    save({scheduled:false});
    return;
  }
  // A conflicting first observation invalidates the plan before any upload.
  const initial=context.plannedCollector===undefined?api:
    guardCollector(api,state.version,context.plannedCollector);
  await installed(initial,state);
  if(action==="status")return evidence(api,state,now);
  if(action==="start"){
    requireHealth(!state.scheduled&&state.mode==="capture"&&state.sourceVersion===await webProof(api,context.base,modules));
    requireHealth(same(await scheduleOf(api),[]));
    await api(schedule,{method:"PUT",body:[{cron:cadence}]});
    requireHealth(same(await scheduleOf(api),[cadence]));
    save({scheduled:true});
    await installed(api,state);
  }else if(action==="disarm"){
    requireHealth(!state.scheduled);
    await publishCollector(context,bootstrapBody(modules),modules.bootstrap,
      {mode:"bootstrap",release:null,sourceVersion:null});
  }else{
    requireHealth(["capture","exercise","deliver"].includes(action));
    await configure(context,action,now);
  }
}
