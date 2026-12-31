// Operator only. Verify provider evidence without creating, editing or
// deleting any resource. Never send a message or run a scheduled check.
import {isDeepStrictEqual as same} from "node:util";
import {hash} from "./stage-candidate.mjs";
import {opaqueHex} from "./monitor-events.mjs";

const empty=value=>Array.isArray(value)&&value.length===0;
const guid=value=>typeof value==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function check(ok){
  if(!ok)throw Error("Unverified private receiver or interrupted bootstrap");
}

// The combined legacy endpoint can omit observability. Require explicit
// disabled controls from the Worker itself and reject contradictory evidence.
export async function privateWorker(api,worker){
  const root="/workers/scripts/"+worker;
  const [sub,domains,legacy,effective]=await Promise.all([
    api(root+"/subdomain"),api("/workers/domains"),api(root+"/settings"),api("/workers/workers/"+worker)]);
  const disabled=s=>s?.enabled===false&&s.previews_enabled===false;
  const obs=effective.observability;
  const old=legacy.observability;
  check(effective.name===worker&&disabled(sub)&&disabled(effective.subdomain)&&
    !domains.some(d=>d.service===worker)&&effective.logpush===false&&empty(effective.tail_consumers)&&
    obs?.enabled===false&&obs.logs?.enabled===false&&obs.traces?.enabled===false&&
    empty(obs.logs.destinations)&&empty(obs.traces.destinations)&&
    legacy.logpush!==true&&!legacy.tail_consumers?.length&&
    (old==null||old.enabled===false&&old.logs?.enabled!==true&&old.traces?.enabled!==true&&
      !old.logs?.destinations?.length&&!old.traces?.destinations?.length));
  return {legacy,effective};
}

function exactReceiver(bytes,source){
  const body=Buffer.from(bytes),first=body.indexOf("\r\n"),split=body.indexOf("\r\n\r\n");
  check(first>=3&&first<=150&&split>first&&split-first<4096);
  const boundary=body.toString("utf8",0,first);
  const headers=body.toString("utf8",first+2,split).split("\r\n");
  const names=headers.filter(line=>/^content-disposition:/i.test(line));
  check(/^--[a-zA-Z0-9_.-]+$/.test(boundary)&&names.length===1&&
    /^content-disposition: *form-data; *name="health\.mjs"(?:; *filename="health\.mjs")?$/i.test(names[0]));
  const payload=Buffer.from(source),end=split+4+payload.length;
  check(payload.length&&body.subarray(split+4,end).equals(payload)&&
    ["","\r\n"].some(s=>body.subarray(end).equals(Buffer.from("\r\n"+boundary+"--"+s))));
}

function timeProof(state,effective,item,dep,now){
  const created=Date.parse(state.created),deployed=Date.parse(dep.created_on);
  // Bucket timestamps may have only whole-second precision.
  check(Number.isSafeInteger(state.start)&&state.start>0&&state.start<=now&&
    created>=state.start-999&&created<=deployed&&deployed>=state.start&&
    deployed<=state.start+60000&&deployed<=now&&
    effective.created_on===dep.created_on&&effective.deployed_on===dep.created_on&&
    item.metadata.created_on===dep.created_on);
}

// Require the original operator, its partial bucket receipt, one upload and
// one matching deployment. A matching name or source alone never suffices.
export async function interrupted({operator,record,modules},worker,bucket,now){
  const {api,account,email}=operator,{state}=record;
  check(account&&email&&same(Object.keys(state).sort(),["created","deployment","key","start"])&&
    state.key===hash(JSON.stringify([account,email,worker,bucket]))&&opaqueHex(state.deployment,32));
  const root="/workers/scripts/"+worker;
  const [{legacy,effective},{items},{deployments},zones,objects]=await Promise.all([
    privateWorker(api,worker),api(root+"/versions?per_page=100"),api(root+"/deployments?per_page=100"),
    api("/zones?name=learnrudi.com"),api("/r2/buckets/"+bucket+"/objects?limit=1")]);
  check(empty(objects)&&opaqueHex(effective.id,32)&&items.length===1&&deployments.length===1&&
    empty(legacy.bindings)&&empty(legacy.compatibility_flags)&&legacy.compatibility_date==="2026-08-01");
  const refs=effective.references;
  check(["workers","domains","queues","durable_objects","dispatch_namespace_outbounds"].every(k=>empty(refs?.[k]))&&
    Object.values(refs).every(empty));
  const [zone]=zones;
  check(zones.length===1&&zone.id&&zone.name==="learnrudi.com"&&zone.status==="active"&&zone.account?.id===account);
  const [item]=items,[dep]=deployments;
  check(guid(item.id)&&item.number===1&&item.metadata?.author_email===email&&item.metadata.source==="api"&&
    guid(dep.id)&&dep.author_email===email&&dep.source==="api"&&dep.strategy==="percentage"&&
    same(dep.versions,[{version_id:item.id,percentage:100}]));
  timeProof(state,effective,item,dep,now);
  const [routes,version,bytes,schedules]=await Promise.all([api("/zones/"+zone.id+"/workers/routes"),
    api(root+"/versions/"+item.id),api(root,{binary:true}),api(root+"/schedules")]);
  const {script,bindings,script_runtime:runtime}=version.resources;
  check(!routes.some(r=>r.script===worker)&&empty(schedules.schedules)&&
    version.id===item.id&&version.number===1&&same(version.metadata,item.metadata)&&empty(bindings)&&
    runtime.compatibility_date===legacy.compatibility_date&&opaqueHex(script.etag,64)&&
    same(script.handlers,["scheduled"])&&same(script.named_handlers,[{name:"Diagnostics",handlers:["record"]}]));
  exactReceiver(bytes,modules.bootstrap);
  const recovery=hash(JSON.stringify([state.key,state.deployment,state.created,state.start,worker,bucket,
    effective.id,item.id,dep.id,script.etag]));
  return {recovery,version:item.id,tag:script.etag};
}
