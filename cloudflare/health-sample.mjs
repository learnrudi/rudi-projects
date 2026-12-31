import {failure,probe,normalize,reorderMs} from "./monitor-events.mjs";
import {firstWrite} from "./health-delivery.mjs";

export function valid(p,version,row,now,source){
  if(version!==p.version||!row||row.service!=="workspace"||row.release!==p.release||
     (source===probe&&(row.status!==200||row.route!=="workspace-api")))return;
  const normalized=normalize(row,source);
  if(!normalized||normalized.completed>now||normalized.time<p.start||
     normalized.completed<=now-reorderMs)return;
  return normalized;
}

const eventKey=(p,item)=>p.root+"events/"+item.completed+"-"+item.reference;
export async function save(files,p,row,item){
  const data=JSON.stringify(row);
  return !!await files.put(eventKey(p,item),data,{...firstWrite,customMetadata:{data}});
}

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const gap=reason=>({health:"gap",reason});

// Pin the observation to this RPC. Never retime, resubmit or accept a
// future-dated event. Only the scheduled synthetic path can wait for skew.
async function inspect(answer,p,clock,pause){
  if(!answer)return gap("empty-result");
  if(answer.version!==p.version||answer.release!==p.release)
    return {health:"drift",reason:"source-drift"};
  const row=answer.row;
  if(row?.route!=="workspace-api"||row.service!=="workspace"||row.release!==p.release||
    !(row.event===probe&&row.status===200||row.event===failure&&row.status>=500))
    return gap("invalid-result");
  const item=normalize(row,row.event);
  if(!item||item.time<p.start)return gap("invalid-result");
  let now=clock();
  const ahead=item.completed-now;
  if(ahead>0&&ahead<=1000){
    await pause(ahead+1);
    now=clock();
  }
  if(item.completed>now)return gap("clock-ahead");
  if(item.completed<=now-reorderMs)return gap("stale-result");
  return {row,item,health:row.event===probe?"healthy":"failed",reason:ahead>0?"clock-wait":null};
}

// An ambiguous write may already have succeeded. Retry only that exact
// conditional put. A conflicting object never proves this observation.
async function persist(files,p,row,item){
  try{return await save(files,p,row,item)?null:"event-conflict"}
  catch{
    try{
      if(await save(files,p,row,item))return "write-retry";
      const saved=await files.head(eventKey(p,item));
      if(saved?.customMetadata?.data===JSON.stringify(row))return "write-confirmed";
      return "event-conflict";
    }catch{return "write-error"}
  }
}

const timedOut=Symbol("timeout");
async function read(env,timeout){
  let timer;
  try{
    return await Promise.race([env.HEALTH_PROBE.check(),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(timedOut),timeout)})]);
  }finally{clearTimeout(timer)}
}

export async function sample(env,p,clock,pause=sleep,timeout=10000){
  const started=clock();
  let answer,retry=false;
  try{answer=await read(env,timeout)}
  catch{
    // Only a transport rejection is retried. No second call for a returned
    // failure, missing value, malformed result or version mismatch.
    if(clock()-started>=reorderMs)return gap("rpc-error");
    retry=true;
    try{answer=await read(env,timeout)}catch{return gap("rpc-error")}
  }
  if(answer===timedOut)return gap("rpc-timeout");
  const inspected=await inspect(answer,p,clock,pause);
  if(!inspected.item)return inspected;
  const {row,item,health,reason}=inspected;
  const write=await persist(env.HEALTH_STORE,p,row,item);
  if(write==="write-error"||write==="event-conflict")return gap(write);
  return {health,reason:write??reason??(retry?"rpc-retry":null)};
}
