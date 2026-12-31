import {pilotScope,validKey,activityDenied} from "./agent-store.mjs";

// Only opaque references cross this boundary. No titles, notes, identities or file bytes.
function reference(row){
  const data=JSON.parse(row.details);
  const stamp=Math.floor(Date.parse(row.saved_at)/1000);
  const base={at:stamp,receipt:"receipt:"+row.id};
  if(data.kind==="agent")return {...base,type:"reported",eventId:data.event.eventId,
    evidence:data.event.evidence??[],outcomeId:data.event.outcomeId};
  const pr=/^github:(\d+):(\d+)$/.exec(row.event_key);
  if(data.kind==="merge"&&pr)return {...base,type:"github",ref:"pr:"+pr[1]+"-"+pr[2]};
  if(data.action==="documents_save"&&validKey(data.documentId)&&validKey(row.revision))
    return {...base,type:"document",ref:"document:"+data.documentId.slice(0,40)+"."+row.revision.slice(0,36)};
  return {...base,type:"save",...(data.createdFor?{outcomeId:data.createdFor}:{})};
}

export async function readEvidence(db,actor,{id,after=0,start,end}){
  if(actor.role!=="reviewer"||!validKey(id)||![start,end,after].every(Number.isSafeInteger)||
     start<1||start>=end||end>Date.now()/1000+60||after<0)return activityDenied;
  const scope=pilotScope(actor);
  const bound=scope.sql+" AND i.plan_uuid=?";
  const keys=[...scope.values,id];
  const [access,rows]=await db.batch([
    db.prepare(`SELECT (SELECT failed_at FROM plan_github WHERE project=p.slug AND enabled=1) failed,
      (SELECT checked_at FROM plan_sync WHERE project=p.slug) checked,
      EXISTS(SELECT 1 FROM plan_github WHERE project=p.slug AND enabled=1) github`+bound).bind(...keys),
    db.prepare(`SELECT id,event_key,saved_at,revision,details FROM plan_activity
      WHERE project IN (SELECT p.slug`+bound+") AND id>? AND saved_at>=? AND saved_at<? ORDER BY id LIMIT 51")
      .bind(...keys,after,new Date(start*1000).toISOString(),new Date(end*1000).toISOString())
  ]);
  const plan=access.results[0];
  if(!plan)return activityDenied;
  const items=rows.results.slice(0,50);
  const github=!plan.github?"unlinked":plan.failed||!plan.checked||Date.parse(plan.checked)<end*1000-1800000?"incomplete":"checked";
  return {id,github,items:items.map(reference),next:rows.results.length>50?items.at(-1).id:null};
}
