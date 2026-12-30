import {failure,probe,normalize,opaqueHex,reorderMs,retentionMs,windowMs} from "./monitor-events.mjs";
import {incidentMonitor} from "./incident-state.mjs";
import {firstWrite,transition,deliver,exercise} from "./health-delivery.mjs";

const minute=60_000;
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const allowed=new Set(["HEALTH_POLICY","HEALTH_STORE","HEALTH_PROBE","HEALTH_MAIL"]);
const hold=()=>{throw Error("Monitoring checkpoint requires review")};

function policy(env){
  const p=JSON.parse(env.HEALTH_POLICY);
  if(p.target!=="rudi-projects"||!uuid.test(p.version)||!opaqueHex(p.deployment,32)||
    !opaqueHex(p.release,20)||!Number.isSafeInteger(p.start)||p.start<1_000_000_000_000||
    !["capture","exercise","deliver"].includes(p.mode)||Object.keys(env).some(k=>!allowed.has(k))||
    (p.mode==="capture"&&env.HEALTH_MAIL)||!env.HEALTH_STORE)hold();
  return {...p,root:"health/v1/"+p.deployment+"/"};
}

function valid(p,version,row,now,source){
  if(version!==p.version||!row||row.service!=="workspace"||row.release!==p.release||
     (source===probe&&(row.status!==200||row.route!=="workspace-api")))return;
  const normalized=normalize(row,source);
  if(!normalized||normalized.completed>now||normalized.time<p.start||
     normalized.completed<=now-reorderMs)return;
  return normalized;
}

async function save(files,p,row,item){
  const key=p.root+"events/"+item.completed+"-"+item.reference;
  const data=JSON.stringify(row);
  return !!await files.put(key,data,{...firstWrite,customMetadata:{data}});
}

// Only the production web Worker receives this private RPC binding.
// Public callers cannot submit a success or choose a destination.
export async function ingest(env,version,row,now=Date.now()){
  const p=policy(env);
  const item=valid(p,version,row,now,failure);
  if(!item)return false;
  return save(env.HEALTH_STORE,p,row,item);
}

async function* entries(files,prefix,after){
  let cursor;
  do{
    const page=await files.list({prefix,include:["customMetadata"],
      ...(cursor?{cursor}:after?{startAfter:prefix+after+"-~"}:{})});
    for(const obj of page.objects){
      if(!obj.key.startsWith(prefix))hold();
      const suffix=obj.key.slice(prefix.length);
      if(!/^\d{13}-/.test(suffix))hold();
      yield {obj,time:Number(suffix.slice(0,13)),suffix:suffix.slice(14)};
    }
    if(page.truncated&&(!page.cursor||page.cursor===cursor))hold();
    cursor=page.truncated?page.cursor:null;
  }while(cursor);
}

function observation({obj,time,suffix}){
  const input=JSON.parse(obj.customMetadata.data);
  const row=normalize(input,input.event);
  if(![probe,failure].includes(input.event)||!row||row.service!=="workspace"||
    row.reference!==suffix||row.completed!==time||input.event===probe&&
    (row.route!=="workspace-api"||row.status!==200))hold();
  return row;
}

async function prune(files,p,cutoff){
  for(const group of ["receipts","ticks","events"]){
    const expired=[];
    const events=group==="events";
    // Failures are ordered by completion but retained from their start time.
    for await(const entry of entries(files,p.root+group+"/")){
      if(entry.time>cutoff+(events?86400000:0))break;
      const valid=group==="ticks"?entry.suffix==="check":
        /^[a-f0-9]{64}-(?:alert|recovered)-(?:accepted|claimed)$/.test(entry.suffix);
      const start=events?observation(entry).time:valid?entry.time:hold();
      if(start>cutoff)continue;
      if(group==="receipts"&&entry.suffix.endsWith("-accepted")){
        const acknowledgment=await files.get(entry.obj.key);
        const fingerprint=acknowledgment&&await acknowledgment.text();
        if(opaqueHex(fingerprint,64)){
          const reverse=p.root+"provider/"+fingerprint;
          const owner=await files.get(reverse);
          if(owner&&await owner.text()===entry.obj.key)await files.delete(reverse);
        }
      }
      expired.push(entry.obj.key);
      if(expired.length===1000){await files.delete(expired.splice(0))}
    }
    if(expired.length)await files.delete(expired);
  }
}

async function sample(env,p,clock){
  try{
    const answer=await env.HEALTH_PROBE.check();
    if(answer&&(answer.version!==p.version||answer.release!==p.release))return "drift";
    if(!answer||answer.row?.route!=="workspace-api")return "gap";
    const row=answer.row;
    if(row.event!==probe&&(row.event!==failure||row.status<500))return "gap";
    const item=valid(p,answer.version,row,clock(),row.event);
    if(!item||!await save(env.HEALTH_STORE,p,row,item))return "gap";
    return row.event===probe?"healthy":"failed";
  }catch{return "gap"}
}

async function settle(files,p,prior,through,cutoff,continuous){
  const streams=new Map(prior?.streams??[]),active=prior?.active??{};
  const observe=incidentMonitor(streams);
  const history=(prior?.history??[]).filter(item=>item.time>cutoff);
  for(const item of history)if(item.opened<=cutoff)item.opened=null;
  const pending=[];
  const held=(prior?.held??[]).filter(item=>item.time>cutoff);
  for(const item of prior?.pending??[]){
    if(item.time<=cutoff||item.opened<=cutoff||item.opened<p.sendFrom||p.mode!=="deliver")continue;
    const receipt=p.root+"receipts/"+item.time+"-"+item.incidentId+"-"+item.event;
    if(await files.head(receipt+"-accepted"))continue;
    if(await files.head(receipt+"-claimed"))held.push({time:item.time,id:item.incidentId,event:item.event});
    else pending.push(item);
  }
  const after=Math.max(prior?.through??p.start-1,cutoff);
  const rows=[];
  for await(const entry of entries(files,p.root+"events/",after)){
    if(entry.time>through)break;
    if(entry.time>after)rows.push(observation(entry));
  }
  rows.sort((a,b)=>a.completed-b.completed||Number(a.event===probe)-Number(b.event===probe));
  for(const row of rows){
    // A delayed successful observation must not clear a newer failure or
    // bridge a missing minute, a changed Worker version or a lost probe.
    if(row.event===probe&&!continuous)continue;
    const change=observe({...row,time:row.completed});
    if(change){
      const item=await transition(p.deployment,change,active);
      history.push(item);
      if(p.mode==="deliver"&&item.opened>=p.sendFrom&&!held.some(h=>h.id===item.incidentId))pending.push(item);
    }
  }
  for(const [name,state] of streams){
    state.recent=state.recent.filter(x=>x.time>through-windowMs);
    if(state.probe?.time<through-windowMs)state.probe=null;
    if(!state.open&&!state.recent.length)streams.delete(name);
    else if(state.last<=cutoff)state.last=-1;
  }
  for(const pair of Object.values(active))if(pair.time<=cutoff)pair.time=null;
  return {through,streams:[...streams],active,pending,history,held};
}

async function dispatch(env,p,pending,now){
  const counts={accepted:0,review:0,held:0,duplicate:0};
  for(const item of pending){
    const result=await deliver(env,p,item,now);
    counts[result]++;
  }
  return counts;
}

export async function runHealth(event,env,clock=Date.now){
  const p=policy(env),files=env.HEALTH_STORE,now=clock();
  const scheduled=event.scheduledTime;
  if(event.cron!=="* * * * *"||!Number.isSafeInteger(scheduled)||scheduled>now||
     now-scheduled>=minute||scheduled<p.start)return "inactive";
  const tick=Math.floor(scheduled/minute)*minute,cutoff=now-retentionMs;
  const key=p.root+"current";
  const snapshot=await files.get(key);
  const prior=snapshot&&await snapshot.json();
  if(prior&&(prior.deployment!==p.deployment||!Number.isSafeInteger(prior.through)||
     !Number.isSafeInteger(prior.tick)||prior.through>now))hold();
  if(prior?.tick>=tick)return "duplicate";
  await prune(files,p,cutoff);
  const marker=await files.get(p.root+"exercise");
  if(marker&&(await marker.json()).time<=cutoff)await files.delete(p.root+"exercise");
  if(!await files.put(p.root+"ticks/"+tick+"-check","started",firstWrite))return "duplicate";
  const health=await sample(env,p,clock);
  const missed=prior?Math.max(0,(tick-prior.tick)/minute-1):0;
  const continuous=health==="healthy"&&!missed&&prior?.version===p.version&&prior.release===p.release;
  const state=await settle(files,p,prior,now-reorderMs,cutoff,continuous);
  const onlyIf=snapshot?{etagMatches:snapshot.etag}:firstWrite.onlyIf;
  const gap=health==="gap"||health==="drift";
  if(!continuous)for(const [,stream] of state.streams)stream.probe=null;
  const gaps=gap?(prior?.gaps??0)+1:0;
  const previous=continuous&&prior.health==="healthy"&&prior.mode===p.mode;
  const healthyCount=health==="healthy"?(previous?Math.min(2,(prior.healthyCount??1)+1):1):0;
  const status={...state,deployment:p.deployment,version:p.version,release:p.release,tick,health,
    gaps,missed,healthyCount,mode:p.mode};
  if(!await files.put(key,JSON.stringify(status),{onlyIf}))return "superseded";
  if(health==="drift"||p.mode==="capture")return health;
  if(p.mode==="exercise")return healthyCount>=2?exercise(env,p,clock()):"held";
  // A lost probe is visible and cannot clear an incident. Independently
  // verified failures must still trigger their own operational alerts.
  const ready=state.pending.filter(row=>continuous||row.event==="alert");
  if(!ready.length)return health;
  return dispatch(env,p,ready,clock());
}
