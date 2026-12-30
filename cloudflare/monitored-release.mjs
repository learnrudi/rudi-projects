// Production Workspace only. A plain release cannot silently remove the probe.
import {pilot} from "./account.mjs";
import {verifyBindings} from "./deploy.mjs";
import {healthModules,sourceConfig,verifyHealthBindings} from "./health-package.mjs";
import {hash} from "./stage-candidate.mjs";
import {opaqueHex} from "./monitor-events.mjs";

export async function producerDigest(source){
  const {base,producer}=await healthModules();
  if(base!==source)throw Error("Monitor requires the exact staged base");
  return hash(producer);
}

export async function monitorPlan({target,state,monitorRequest},source){
  const prior=state.webMonitor;
  if(!prior&&monitorRequest===undefined)return {};
  if(target!==pilot||!state.releaseVersion||prior&&(!opaqueHex(prior.plainBuild,64)||
    !opaqueHex(prior.base,64)||!opaqueHex(prior.producer,64)||!opaqueHex(prior.release,20)))
    throw Error("Invalid Workspace monitoring receipt");
  if(monitorRequest==="detach"){
    if(!prior)throw Error("No registered monitor to detach");
    return {transition:true,monitorApproval:"detach"};
  }
  const {base,producer,release}=await healthModules();
  if(base!==source||monitorRequest!==undefined&&monitorRequest!==hash(producer))
    throw Error("Monitor requires the exact reviewed module pair");
  return {producer,release,transition:!prior,monitorApproval:hash(producer)};
}

export function webConfig(config,monitored){
  return monitored?sourceConfig(config):config;
}

export function monitorBuild(entry,plain,source,schema,profiles){
  const {state,transition,producer,release}=entry;
  if(!producer&&!transition)return {};
  const plainBuild=hash(JSON.stringify(plain)+source);
  if(transition&&(plainBuild!==(state.webMonitor?.plainBuild??state.build)||
    state.releaseSchema!==schema||profiles!=="current"))
    throw Error("Monitoring changes require the current base, access and schema");
  if(!producer)return {webMonitor:null};
  return {webMonitor:{base:hash(source),producer:hash(producer),release,plainBuild}};
}

// Validate the whole binding set before the ordinary app-only check. In
// particular, preserve the base invitation sender and recipient restrictions.
export function appView(live,config){
  if(config.main_module!=="health-web.mjs")return live;
  verifyHealthBindings(live.bindings,config.bindings);
  verifyBindings(live.bindings,config.bindings);
  return {...live,bindings:live.bindings.filter(b=>b.name!=="HEALTH_SINK"&&b.name!=="HEALTH_VERSION")};
}

// Adapt only the Workspace publisher's version transport. This keeps the
// installed staging job, client publishers and canonical rollback code intact.
export function webVersion(entry,source){
  const {producer,root,operator,previous,config,previousConfig}=entry;
  if(!producer&&!entry.transition)return entry;
  if(entry.target!==pilot||root!=="/workers/scripts/"+pilot.worker)throw Error("Unexpected monitored Worker");
  const api=async(path,options)=>{
    if(producer&&path===root+"/versions"&&options?.method==="POST"){
      const {body}=options;
      if(!body.has("worker.mjs")||body.has("health-web.mjs"))throw Error("Unexpected version modules");
      body.set("health-web.mjs",new Blob([producer],{type:"application/javascript+module"}),"health-web.mjs");
    }
    const result=await operator.api(path,options);
    if(path===root&&options?.binary)verifyWebModules(result,source,producer);
    if(path.startsWith(root+"/versions/")){
      const expected=path===root+"/versions/"+previous?previousConfig:config;
      verifyHealthBindings(result.resources.bindings,expected.bindings);
    }
    return result;
  };
  return {...entry,operator:{...operator,api}};
}

// Cloudflare returns multipart module bytes, sometimes without a filename.
// Check exact names, count and complete payloads, including trailing newlines.
export function verifyWebModules(bytes,source,producer){
  const body=Buffer.from(bytes);
  const first=body.indexOf("\r\n");
  const boundary=body.subarray(0,first).toString();
  const fail=()=>{throw Error("Released Workspace modules differ")};
  if(first<3||first>150||!/^--[a-zA-Z0-9_.-]+$/.test(boundary))fail();
  const expected=new Map([["worker.mjs",source]]);
  if(producer)expected.set("health-web.mjs",producer);
  let start=first+2;
  while(expected.size){
    const split=body.indexOf("\r\n\r\n",start);
    if(split<start||split-start>4096)fail();
    const header=body.toString("utf8",start,split);
    const name=/^content-disposition: *form-data; *name="([^"]+)"/im.exec(header)?.[1];
    if(!expected.has(name))fail();
    const payload=Buffer.from(expected.get(name));
    const end=split+4+payload.length;
    if(!body.subarray(split+4,end).equals(payload))fail();
    expected.delete(name);
    const marker="\r\n"+boundary+(expected.size?"\r\n":"--");
    if(body.toString("utf8",end,end+marker.length)!==marker)fail();
    start=end+marker.length;
  }
  if(!["","\r\n"].includes(body.toString("utf8",start)))fail();
}
