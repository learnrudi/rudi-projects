import {appendEvents} from "./activity.mjs";
import {canCreate,denied,result} from "./invitations.mjs";
import {lifecycleColumn,portfolioScope,statusEvent,validPortfolioSlug} from "./initiative-status.mjs";
import {hostedSpace} from "./remote-mcp/workforce-work.mjs";

const changed=()=>result(409,{reason:"retirementChanged"});
const ownerScope=portfolioScope+" AND m.role='owner' AND EXISTS (SELECT 1 FROM organization_accounts o WHERE o.organization='rudi' AND o.email=m.email AND o.enabled=1)";
const ownerFrom=" FROM projects p JOIN members m ON m.project=p.slug WHERE "+ownerScope;
const currentOwner=ownerFrom+" AND p.slug=? AND p.revision=?";
const keys=(value,allowed)=>value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).every(key=>allowed.includes(key));
const reasons=["Completed","Consolidated","Superseded","Abandoned","Duplicate"];
const needsTarget=["Consolidated","Superseded","Duplicate"];

// Pin both the plan and independent run/dependency state. A competing edit
// must not leave an activity receipt without its corresponding status change.
const incoming=`SELECT 1 FROM projects d, json_each(d.document,'$.tasks') t,
  json_each(t.value,'$.prerequisites') r
  WHERE d.active=1 AND d.client='rudi-online' AND d.slug<>p.slug
  AND t.value->>'$.retired' IS NULL AND t.value->>'$.status'<>'Done'
  AND r.value->>'$.workspace'=? AND 'w-'||(r.value->>'$.project')=p.slug`;
const unfinished=`SELECT 1 FROM operation_records r WHERE r.project=p.slug AND r.kind='run'
  AND NOT EXISTS (SELECT 1 FROM operation_records n WHERE n.project=r.project AND n.record=r.record AND n.version>r.version)
  AND NOT coalesce(r.document->>'$.rejected',0)
  AND EXISTS (SELECT 1 FROM json_each(r.document,'$.steps') s WHERE s.value->>'$.state'<>'Done')`;
const clear=`NOT EXISTS (${incoming}) AND NOT EXISTS (${unfinished})`;

async function inspect(db,scope){
  const row=await db.prepare(`SELECT p.slug,p.client,${lifecycleColumn},
    EXISTS (${incoming}) AS dependent, EXISTS (${unfinished}) AS running,
    (SELECT count(DISTINCT record) FROM operation_records WHERE project=p.slug AND kind='workflow') AS workflows,
    coalesce(json_array_length(p.document,'$.library.items'),0) AS documents,
    (SELECT json_group_array(json_object('id',t.value->>'$.id','dependencies',
      coalesce(json_array_length(t.value,'$.needs'),0)+coalesce(json_array_length(t.value,'$.prerequisites'),0)))
      FROM json_each(p.document,'$.tasks') t WHERE t.value->>'$.retired' IS NULL AND t.value->>'$.status'<>'Done') AS tasks
    ${currentOwner}`).bind(hostedSpace,...scope).first();
  if(!row||!validPortfolioSlug(row)||row.lifecycle==="Archived")return null;
  const {dependent,running,workflows,documents,tasks}=row;
  return {dependent:!!dependent,running:!!running,workflows,documents,tasks:JSON.parse(tasks)};
}

function recordOf(input,review){
  const {reason,successor,decisions,checked}=input;
  if(!reasons.includes(reason)||checked!==true||!Array.isArray(decisions)||
    decisions.length!==review.tasks.length||reason==="Completed"&&decisions.length)return;
  if(successor!==null&&(!keys(successor,["slug","revision"])||typeof successor.slug!=="string"||
    typeof successor.revision!=="string"||successor.slug===input.slug||
    !validPortfolioSlug({slug:successor.slug,client:successor.slug.startsWith("w-")?"rudi-online":"rudi"})))return;
  if(!successor&&needsTarget.includes(reason))return;
  const ids=new Set(review.tasks.map(t=>t.id));
  for(const item of decisions){
    if(!keys(item,["id","choice","target"])||!ids.delete(item.id))return;
    if(item.choice==="Transferred"){
      if(!successor||typeof item.target!=="string"||!item.target)return;
    }else if(!["Deferred","Cancelled"].includes(item.choice)||item.target!==undefined)return;
  }
  return {reason,successor,decisions,checked};
}

// A transfer references a real task already accepted into the successor.
// This action cannot copy private content or make decisions on another plan.
const destination=`SELECT 1 ${currentOwner}
  AND coalesce((SELECT e.details->>'$.lifecycle' FROM plan_activity e WHERE e.project=p.slug
    AND e.details->>'$.lifecycle' IS NOT NULL ORDER BY e.id DESC LIMIT 1),'Automatic')<>'Archived'
  AND NOT EXISTS (SELECT 1 FROM json_each(?) a WHERE a.value->>'$.choice'='Transferred'
    AND NOT EXISTS (SELECT 1 FROM json_each(p.document,'$.tasks') t WHERE t.value->>'$.retired' IS NULL
    AND t.value->>'$.id'=a.value->>'$.target'))`;

export async function retirementAction(env,actor,input){
  if(!canCreate(env,actor))return denied();
  const {action,slug,planRevision}=input;
  const reading=action==="reviewRetirement";
  const fields=["action","slug","planRevision"];
  if(!reading)fields.push("reason","successor","decisions","checked");
  if(!keys(input,fields)||typeof slug!=="string"||typeof planRevision!=="string")return result(400);
  const owner=[actor.email,Number(env.CLIENT==="rudi")];
  const scope=[...owner,slug,planRevision];
  const review=await inspect(env.DB,scope);
  if(!review)return changed();
  if(reading)return result(200,review);
  if(review.dependent||review.running)return changed();
  const record=recordOf(input,review);
  if(!record)return result(400);
  const {successor,reason,decisions}=record;
  const revision=crypto.randomUUID();
  const target=successor?[...owner,successor.slug,successor.revision,JSON.stringify(decisions)]:[];
  const update=env.DB.prepare(`UPDATE projects SET revision=?,edited_by=?,edited_at=?
    WHERE slug IN (SELECT p.slug ${currentOwner} AND ${clear})
    ${successor?"AND EXISTS ("+destination+")":""} RETURNING revision`)
    .bind(revision,actor.sub,new Date().toISOString(),...scope,hostedSpace,...target);
  const details=statusEvent("Archived");
  details.changes.push(reason,...["Transferred","Deferred","Cancelled"].map(choice=>
    choice+" · "+decisions.filter(item=>item.choice===choice).length));
  details.retirement=record;
  const event=appendEvents(slug,revision,[{key:"lifecycle:"+revision,details}]);
  const [saved]=await env.DB.batch([update,env.DB.prepare(event.sql).bind(...event.params)]);
  return saved.results[0]?.revision===revision?result(200,{revision,status:"Archived"}):changed();
}
