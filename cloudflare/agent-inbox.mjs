import {activityDenied,validKey,pilotScope,pilots} from "./agent-store.mjs";

const conflict={error:"Already reviewed or access changed. Refresh before continuing."};
const pending=["gap","suggestion","unfiled"];
const actions={file:"filed",accept:"accepted",dismiss:"dismissed"};
function scopeFor(actor,accept=false){
  const scope=pilotScope(actor);
  // Check every named target in the same statement as the group decision.
  // A stale suggestion stays visible and can still be dismissed.
  const active=accept?` AND (agent_events.body->>'$.taskId' IS NULL OR EXISTS(
    SELECT 1 FROM json_each(p.document,'$.tasks') t
    WHERE t.value->>'$.id'=agent_events.body->>'$.taskId' AND t.value->>'$.retired' IS NULL))`:"";
  return {sql:"owner=? AND EXISTS(SELECT 1"+scope.sql+active+" AND (agent_events.project IS NULL OR agent_events.project=p.slug))",
    values:[actor.email,...scope.values]};
}

async function review(db,actor,input){
  const {eventId,id,action}=input;
  if(!validKey(eventId)||!Object.hasOwn(actions,action))return conflict;
  const scope=scopeFor(actor,action==="accept");
  const item=await db.prepare("SELECT state,project,outcome FROM agent_events WHERE event_id=? AND "+scope.sql)
    .bind(eventId,...scope.values).first();
  if(!item||!pending.includes(item.state)||action!=="dismiss"&&(action==="file")!==(item.state==="unfiled"))return conflict;
  const allowed=await pilots(db,actor);
  const project=action==="file"?allowed.find(p=>p.id===id)?.slug:item.project;
  if(!project&&action!=="dismiss")return conflict;
  const target=pilotScope(actor);
  // Only decide on the rows shown together. Late arrivals remain pending.
  const ids=input.eventIds??[eventId];
  if(!Array.isArray(ids)||!ids.length||ids.length>100||ids[0]!==eventId||!ids.every(validKey))return conflict;
  const query="state=? AND project IS ? AND outcome=? AND event_id IN (SELECT value FROM json_each(?)) AND "+scope.sql;
  const params=[item.state,item.project,item.outcome,JSON.stringify(ids),...scope.values];
  const result=await db.prepare(`UPDATE agent_events SET state=CASE
    WHEN ?='file' AND body->>'$.kind'='suggestion' THEN 'suggestion' ELSE ? END,resolved=?,project=?
    WHERE `+query+" AND (SELECT count(*) FROM agent_events WHERE "+query+")=?"+
    " AND (? IS NULL OR EXISTS(SELECT 1"+target.sql+" AND p.slug=?)) RETURNING event_id eventId,state")
    .bind(action,actions[action],new Date().toISOString(),project??null,...params,...params,ids.length,
      project??null,...target.values,project??null).all();
  return result.results.find(r=>r.eventId===eventId)??conflict;
}

async function overview(db,actor,plans){
  const {sql,values}=scopeFor(actor);
  const rows=(await db.prepare(`SELECT state,body,project FROM agent_events WHERE
    state IN ('gap','suggestion','unfiled') AND `+sql+" ORDER BY seq DESC LIMIT 101").bind(...values).all()).results;
  const groups=new Map();
  for(const row of rows.slice(0,100)){
    const event=JSON.parse(row.body);
    const key=JSON.stringify([row.project,row.state,event.outcomeId]);
    if(!groups.has(key))groups.set(key,{state:row.state,project:row.project,events:[]});
    groups.get(key).events.push(event);
  }
  const zone=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"});
  const today=zone.format(new Date());
  const stats=await db.prepare(`SELECT json_extract(body,'$.source') source,
    count(DISTINCT outcome) total,count(DISTINCT project) initiatives FROM agent_events
    WHERE state='filed' AND received>=? AND `+sql+" GROUP BY source ORDER BY source")
    .bind(today+"T"+(zone.format(new Date(today+"T04:00:00Z"))===today?"04":"05")+":00:00.000Z",...values).all();
  const coverage=await db.prepare(`SELECT body,received FROM agent_events WHERE state='coverage' AND `+
    sql+" ORDER BY seq DESC LIMIT 4").bind(...values).all();
  const devices=await db.prepare("SELECT id,role FROM agent_devices WHERE owner=? AND enabled=1 AND project IN (SELECT p.slug"+
    pilotScope(actor).sql+")").bind(actor.email,...pilotScope(actor).values).all();
  return {plans,groups:[...groups.values()],more:rows.length>100,stats:stats.results,devices:devices.results,
    coverage:coverage.results.map(r=>({summary:JSON.parse(r.body).summary,received:r.received}))};
}

export async function ownerActivity(env,actor,input){
  if(!actor||actor.email!==env.WORKSPACE_OWNER||env.CLIENT!=="rudi")return activityDenied;
  const db=env.DB.withSession("first-primary");
  const plans=await pilots(db,actor);
  if(!plans.length)return {disabled:true};
  if(!input){
    const name=env.ACCESS_ISSUER&&await db.prepare("SELECT name FROM workspace_profiles WHERE issuer=? AND email=?")
      .bind(env.ACCESS_ISSUER,actor.email).first("name");
    return {...await overview(db,actor,plans),firstName:name?.trim().split(/\s+/)[0]||""};
  }
  if(input.action==="revoke"&&validKey(input.device)){
    const scope=pilotScope(actor);
    const result=await db.prepare("UPDATE agent_devices SET enabled=0 WHERE owner=? AND id=? AND enabled=1 AND project IN (SELECT p.slug"+
      scope.sql+") RETURNING id").bind(actor.email,input.device,...scope.values).first();
    return result??conflict;
  }
  return review(db,actor,input);
}
