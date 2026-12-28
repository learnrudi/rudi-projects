import {appendEvents} from "./activity.mjs";
import {canCreate,denied,result} from "./invitations.mjs";

// The authenticated host supplies the email and original-project eligibility.
export const portfolioScope=`p.active=1 AND m.email=? AND m.enabled=1 AND
  (p.client='rudi-online' OR (?=1 AND p.client='rudi' AND m.role='owner'))`;
export const validPortfolioSlug=row=>(row.client==="rudi"?/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/:/^w-[a-f0-9]{64}$/).test(row.slug);

// A lifecycle change is an append-only activity event. It survives full plan saves
// and never changes the access flag or the contents of an exported document.
export const lifecycleColumn=`(SELECT e.details->>'$.lifecycle' FROM plan_activity e
  WHERE e.project=p.slug AND e.details->>'$.lifecycle' IS NOT NULL
  ORDER BY e.id DESC LIMIT 1) AS lifecycle`;

const automaticStatus=({total,done})=>total>0&&total===done?"Completed":"Active";
export function initiativeStatus(progress,override,type){
  if(override==="Paused"||override==="Archived")return override;
  return progress?(type==="role"?"Active":automaticStatus(progress)):null;
}

export function statusEvent(status){
  return {kind:"edit",role:"owner",fields:["Initiative status"],changes:[
    status==="Automatic"?"Resumed automatic status":"Initiative "+status.toLowerCase()
  ],lifecycle:status};
}

export async function setInitiativeStatus(env,actor,input){
  const {slug,planRevision,status}=input;
  if(!canCreate(env,actor))return denied();
  if(!["Paused","Archived","Automatic"].includes(status)||typeof slug!=="string"||
    typeof planRevision!=="string"||!planRevision||
    Object.keys(input).some(k=>!["slug","planRevision","status","action"].includes(k)))return result(400);
  const online=validPortfolioSlug({slug,client:"rudi-online"});
  if(!online&&(env.CLIENT!=="rudi"||!validPortfolioSlug({slug,client:"rudi"})))return result(400);
  const revision=crypto.randomUUID();
  const update=env.DB.prepare(`UPDATE projects SET revision=?,edited_by=?,edited_at=?
    WHERE slug=? AND revision=? AND active=1 AND client=?
    AND EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND enabled=1 AND role='owner') RETURNING revision`)
    .bind(revision,actor.sub,new Date().toISOString(),slug,planRevision,online?"rudi-online":"rudi",actor.email);
  const event=appendEvents(slug,revision,[{key:"lifecycle:"+revision,details:statusEvent(status)}]);
  const [saved]=await env.DB.batch([update,env.DB.prepare(event.sql).bind(...event.params)]);
  return saved.results[0]?.revision===revision?result(200,{revision}):result(409,{reason:"statusChanged"});
}
