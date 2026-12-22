import {bounds,sectionNames,validatePlan} from "../src/plan.mjs";
import {appendEvents,hosted} from "./activity.mjs";
import {publicFeed} from "./github-settings.mjs";

export const cadence="*/15 * * * *";
const source="github-merge-sync";

async function readMerges(target,request,until){
  const feed=await publicFeed(target.repo,request);
  if(feed.repo!==target.repo||feed.repoId!==target.repoId||feed.branch!==target.branch||
    (target.version==="pilot"&&!feed.events.length))throw Error("Unexpected merge feed");
  return feed.events.filter(e=>Date.parse(e.details.merged)>Date.parse(target.after)&&Date.parse(e.details.merged)<=until)
    .sort((a,b)=>a.details.merged.localeCompare(b.details.merged)||a.details.number-b.details.number);
}

function short(text){
  return text.length<=120?text:text.slice(0,119).toWellFormed()+"…";
}

export function applyMerges(document,events,target){
  // Edit only schedule and link metadata. D1 stores immutable R2 references,
  // while validatePlan expects file bytes. Leave those records untouched.
  const plan=JSON.parse(document);
  const sections=sectionNames(plan);
  const group=sections.find(s=>s.toLowerCase()==="github merges")??"GitHub merges";
  if(!sections.includes(group))plan.sections=[...sections,group];
  const library=plan.library??={items:[],folders:[]};
  let folder=library.folders.find(f=>f.toLowerCase()==="github");
  if(!folder){folder="GitHub";library.folders.push(folder)}
  const dates=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});
  for(const {details:pr} of events){
    const date=dates.format(new Date(pr.merged));
    if(date>bounds(plan)[1])plan.endDate=date;
    const suffix=target.version==="pilot"?pr.number:target.repoId+"-"+pr.number;
    const id="pr-"+suffix,link="merge-"+suffix;
    if(plan.tasks.some(t=>t.id===id)||library.items.some(d=>d.id===link||d.url===pr.url))
      throw Error("Existing task or link needs reconciliation");
    const scheduledDate=date<bounds(plan)[0]?bounds(plan)[0]:date;
    plan.tasks.push({id,name:short(pr.title),group,lead:"",assignee:"",start:scheduledDate,end:scheduledDate,completedOn:date,
      status:"Done",kind:"work",needs:[],notes:"Merged #"+pr.number+" into "+pr.branch+" on "+pr.merged+". "+pr.url+" · "+pr.commit});
    library.items.push({id:link,title:short("#"+pr.number+" · "+pr.title),type:"Pull request",folder,url:pr.url});
  }
  validatePlan({...plan,library:{...library,items:library.items.filter(item=>!item.filename)}});
  const value=JSON.stringify(plan);
  if(new TextEncoder().encode(value).length>1800000)throw Error("Plan metadata limit reached");
  return value;
}

const member=`EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND enabled=1 AND role='owner')`;
const scope=`slug=? AND client=? AND active=1 AND ${member}
  AND json_extract(document,'$.type')='project'
  AND EXISTS (SELECT 1 FROM plan_github WHERE project=projects.slug AND owner=? AND enabled=1 AND version=?)`;
export async function sync(io,target,owner,request=fetch,preview=false,until=Date.now()){
  const keys=[target.slug,target.client,owner,owner,target.version];
  const stamp=new Date().toISOString();
  const [state]=await io.rows(`SELECT revision,document
    FROM projects WHERE ${scope}`,keys);
  if(!state)throw Error("Active plan and owner required");
  const events=await readMerges(target,request,until);
  const recorded=await io.rows(`SELECT event_key FROM plan_activity WHERE project=? AND event_key IN
    (SELECT value FROM json_each(?))`,[target.slug,JSON.stringify(events.map(e=>e.key))]);
  const seen=new Set(recorded.map(r=>r.event_key));
  const fresh=events.filter(e=>!seen.has(e.key));
  const statements=[];
  let revision=state.revision;
  if(fresh.length){
    const document=applyMerges(state.document,fresh,target);
    revision=crypto.randomUUID();
    statements.push({sql:`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
      WHERE ${scope} AND revision=? RETURNING revision`,
      params:[document,revision,source,stamp,...keys,state.revision]},appendEvents(target.slug,revision,fresh));
  }
  statements.push({sql:`INSERT INTO plan_sync(project,checked_at)
    SELECT slug,? FROM projects WHERE ${scope} AND revision=?
    ON CONFLICT(project) DO UPDATE SET checked_at=max(checked_at,excluded.checked_at) RETURNING project`,
    params:[stamp,...keys,revision]});
  if(target.failed)statements.push({sql:`UPDATE plan_github SET failed_at=NULL
    WHERE project=? AND version=? AND changes()=1 RETURNING project`,params:[target.slug,target.version]});
  if(!preview){
    const result=await io.batch(statements);
    if(!result.at(-1)?.results?.length)throw Error("Changed plan or access. Retry next check.");
  }
  return {previous:state.revision,revision,merges:fresh.map(e=>e.details)};
}

export function database(db){
  return {
    rows:async(sql,params)=>(await db.prepare(sql).bind(...params).all()).results,
    batch:statements=>db.batch(statements.map(({sql,params})=>db.prepare(sql).bind(...params)))
  };
}

export async function scheduled(controller,env){
  if(controller.cron!==cadence||!hosted(env)||env.CLIENT!=="rudi")return;
  const io=database(env.DB);
  const owner=env.WORKSPACE_OWNER;
  // Oldest attempt first. Bound outbound calls per invocation, including
  // failures. A feed outage must never block another project's import.
  const targets=await io.rows(`SELECT p.slug,p.client,g.repo,g.repo_id AS repoId,g.branch,
      g.start_at AS 'after',g.version,g.failed_at AS failed
    FROM plan_github g JOIN projects p ON g.project=p.slug
    JOIN members m ON m.project=p.slug AND g.owner=m.email
    LEFT JOIN plan_sync s ON s.project=p.slug
    WHERE g.owner=? AND g.enabled=1 AND m.enabled=1 AND m.role='owner' AND p.active=1
      AND p.client IN ('rudi','rudi-online') AND json_extract(p.document,'$.type')='project'
    ORDER BY coalesce(g.failed_at,s.checked_at,''),g.project LIMIT 10`,[owner]);
  for(const target of targets){
    try{await sync(io,target,owner)}
    catch{
      await io.rows(`UPDATE plan_github SET failed_at=? WHERE project=? AND version=? AND enabled=1`,
        [new Date().toISOString(),target.slug,target.version]);
    }
  }
}
