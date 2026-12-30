// Scheduled web staging only. No listener, credentials or notification transport.
import {sampleOrigin,sampleOwner,sandbox} from "./sandbox.mjs";
import {organizationAccess} from "./workspace-accounts.mjs";
import {incidentMonitor} from "./incident-state.mjs";
import {category,rejection,release} from "./diagnostics.mjs";
import {failure,probe,normalize,opaqueHex,reorderMs,windowMs,retentionMs} from "./monitor-events.mjs";

const prefix="stage-health/v1/",events=prefix+"events/",current=prefix+"current";
const minute=60_000;
const bindings=new Set(["STAGE_DB","STAGE_FILES","STAGE_BUILD","STAGE_OWNER","STAGE_ISSUER","STAGE_AUD","STAGE_FALLBACK"]);
const eligible=env=>opaqueHex(env?.STAGE_BUILD,40)&&env.STAGE_DB&&env.STAGE_FILES&&
  env.STAGE_OWNER&&env.STAGE_AUD&&env.STAGE_ISSUER&&Object.keys(env).every(key=>bindings.has(key));
const random=()=>crypto.randomUUID().replaceAll("-","");
const eventKey=/^stage-health\/v1\/events\/(\d{13})-(check|[a-f0-9]{32})$/;

function store(files,row,suffix){
  const valid=normalize(row,row.event);
  if(!valid||valid.service!=="workspace")throw Error("Invalid staging observation");
  const data=JSON.stringify(row);
  return files.put(events+valid.completed+"-"+suffix,data,{
    onlyIf:{etagDoesNotMatch:"*"},customMetadata:{data}});
}

async function capture(files,row){
  const running=await files.head(current);
  if(!running||Date.now()-running.uploaded.getTime()>windowMs)return;
  await store(files,row,row.reference);
}

// The application has already classified the response and minted the reference.
// Only the enumerated route leaves the request handler. Never retain the request.
export function stageDiagnostic(request,env,ctx,response,started){
  try{
    if(!eligible(env)||!ctx?.waitUntil||response.status<400)return;
    const reference=response.headers.get("X-Workspace-Reference");
    if(!opaqueHex(reference,32))return;
    const status=response.status,route=category(request);
    const row={event:failure,time:started,service:"workspace",route,release,status,reference,
      kind:status>=500?"unavailable":rejection(status),durationMs:Date.now()-started};
    ctx.waitUntil(capture(env.STAGE_FILES,row).catch(()=>{}));
  }catch{ /* A failed diagnostic cannot change an application response. */ }
}

async function sampleList(env,workspace){
  const body=JSON.stringify({action:"list"});
  const request=new Request(sampleOrigin+"/workspace/api",{method:"POST",body,headers:{
    Origin:sampleOrigin,"Content-Type":"application/json","Content-Length":String(body.length)}});
  // Only a platform scheduled event can run this fixed internal sample read.
  // External requests always use the normal signed Access path.
  const response=await sandbox(request,env,async(req,sample)=>{
    if(!await organizationAccess(sample.DB,sampleOwner))return new Response(null,{status:403});
    return workspace(req,sample,{email:sampleOwner,sub:"sample-owner"},"/workspace/api");
  });
  if(response.status!==200||response.headers.get("X-Workspace-Build")!==env.STAGE_BUILD)return false;
  const data=await response.json();
  return data.email===sampleOwner&&data.plans?.some(p=>p.slug==="w-"+"1".repeat(64)&&p.role==="owner");
}

async function readWindow(files,after,through){
  const records=[];
  let cursor;
  do{
    const page=await files.list({prefix:events,include:["customMetadata"],
      ...(cursor?{cursor}:{startAfter:events+after+"-~"})});
    for(const object of page.objects){
      const match=eventKey.exec(object.key);
      if(!match)continue;
      const time=Number(match[1]);
      if(time>through)return records;
      if(time<=after)continue;
      const row=JSON.parse(object.customMetadata.data);
      const item=normalize(row,row.event);
      if(![probe,failure].includes(row.event)||!item||item.service!=="workspace"||item.completed!==time||
        (match[2]!=="check"&&(row.event!==failure||row.reference!==match[2])))
        throw Error("Unexpected staging evidence");
      records.push({...item,time});
    }
    cursor=page.truncated?page.cursor:null;
  }while(cursor);
  return records;
}

async function expire(files,cutoff){
  const page=await files.list({prefix:events,limit:1000});
  const expired=page.objects.filter(({key})=>{
    const match=eventKey.exec(key);
    return match&&Number(match[1])<=cutoff;
  });
  if(expired.length)await files.delete(expired.map(o=>o.key));
}

// State and transitions share a conditional write. Replays cannot publish a
// second transition. A read can only recover its own workspace-api stream.
export function advance(previous,records,through){
  const streams=new Map(previous?.streams);
  const cutoff=through+reorderMs-retentionMs;
  const observe=incidentMonitor(streams);
  const changes=(previous?.changes??[]).filter(item=>item.time>cutoff);
  records.sort((a,b)=>a.time-b.time||Number(a.event===probe)-Number(b.event===probe));
  for(const row of records){
    const change=observe(row);
    if(change)changes.push(change);
  }
  for(const [key,state] of streams){
    state.recent=state.recent.filter(row=>row.time>through-windowMs);
    if(state.probe?.time<through-windowMs)state.probe=null;
    if(!state.open&&!state.recent.length)streams.delete(key);
    else if(state.last<=cutoff)state.last=-1;
  }
  return {streams:[...streams],changes,through};
}

export async function stageTick(event,env,workspace,now=Date.now()){
  if(!eligible(env)||event.cron!=="* * * * *")return;
  const scheduled=event.scheduledTime,files=env.STAGE_FILES;
  if(!Number.isSafeInteger(scheduled)||scheduled>now||now-scheduled>=minute)return;
  const tick=Math.floor(scheduled/minute)*minute;
  const object=await files.get(current);
  const previous=object&&await object.json();
  if(previous&&previous.tick>=tick)return;
  const healthy=await sampleList(env,workspace).catch(()=>false);
  const check={event:healthy?probe:failure,time:tick,service:"workspace",route:"workspace-api",
    release,status:healthy?200:503,reference:random()};
  const inserted=await store(files,check,"check");
  // A previous attempt may have stored the observation and stopped before
  // checkpointing. Keep the original outcome and recover the unfinished tick.
  if(!inserted){
    const prior=await (await files.get(events+tick+"-check")).json();
    if(!normalize(prior,prior.event)||prior.release!==release||prior.time!==tick||
      prior.route!=="workspace-api"||prior.service!=="workspace"||![failure,probe].includes(prior.event))
      throw Error("Unverified staging checkpoint");
    check.event=prior.event;
  }
  const through=tick-reorderMs;
  const after=Math.max(previous?.through??through-windowMs,tick-retentionMs);
  const records=await readWindow(files,after,through);
  const next=advance(previous,records,through);
  const onlyIf=object?{etagMatches:object.etag}:{etagDoesNotMatch:"*"};
  const saved=await files.put(current,JSON.stringify({...next,tick,build:env.STAGE_BUILD,release,healthy:check.event===probe}),{onlyIf});
  if(saved)await expire(files,tick-retentionMs);
}
