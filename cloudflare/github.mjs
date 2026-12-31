import {bounds,sectionNames,validatePlan} from "../src/plan.mjs";
import {appendEvents,hosted} from "./activity.mjs";
import {publicFeed} from "./github-settings.mjs";
import {workspaceName,workspaceRepoId} from "./workspace-repository.mjs";

export const cadence="*/15 * * * *";
const source="github-merge-sync";

async function readMerges(io,target,read,until){
  const feed=await read(target.repo);
  const workspace=target.repoId===workspaceRepoId&&workspaceName(target.repo);
  if((feed.repo!==target.repo&&!workspace)||feed.repoId!==target.repoId||feed.branch!==target.branch||
    (target.version==="pilot"&&!feed.events.length))throw Error("Unexpected merge feed");
  const events=feed.events.filter(e=>Date.parse(e.details.merged)>Date.parse(target.after)&&Date.parse(e.details.merged)<=until)
    .sort((a,b)=>a.details.merged.localeCompare(b.details.merged)||a.details.number-b.details.number);
  // Validate the entire imported history before accepting a new name or advancing the check.
  const recorded=workspace?await io.rows(`SELECT event_key,json_extract(details,'$.commit') AS sha
    FROM plan_activity WHERE project=? AND event_key GLOB ?`,[target.slug,"github:"+workspaceRepoId+":*"]):
    await io.rows(`SELECT event_key FROM plan_activity WHERE project=? AND event_key IN
      (SELECT value FROM json_each(?))`,[target.slug,JSON.stringify(events.map(e=>e.key))]);
  if(workspace){
    const history=new Map(feed.events.map(e=>[e.key,e.details.commit]));
    if(recorded.some(row=>history.get(row.event_key)!==row.sha))throw Error("Incomplete or conflicting merge history");
  }
  const seen=new Set(recorded.map(r=>r.event_key));
  return {repo:feed.repo,fresh:events.filter(e=>!seen.has(e.key))};
}

function short(text){
  return text.length<=120?text:text.slice(0,119).toWellFormed()+"…";
}

export function applyMerges(document,events,target){
  // Uploaded files stay in R2. Validate their IDs and listed metadata alongside links.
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
    (library.taskLinks??=[]).push({taskId:id,documentId:link});
  }
  validatePlan(plan,true);
  const value=JSON.stringify(plan);
  if(new TextEncoder().encode(value).length>1800000)throw Error("Plan metadata limit reached");
  return value;
}

const member=`EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND enabled=1 AND role='owner')`;
const scope=`slug=? AND client=? AND active=1 AND ${member}
  AND json_extract(document,'$.type')='project'
  AND EXISTS (SELECT 1 FROM plan_github WHERE project=projects.slug AND owner=? AND enabled=1 AND version=?
    AND repo=? AND repo_id=? AND branch=?)`;
export function sync(io,target,owner,request=fetch,preview=false,until=Date.now()){
  return importFeed(io,target,owner,name=>publicFeed(name,request),preview,until);
}

async function importFeed(io,target,owner,read,preview=false,until=Date.now()){
  const keys=[target.slug,target.client,owner,owner,target.version,target.repo,target.repoId,target.branch];
  const stamp=new Date().toISOString();
  const tracking="EXISTS(SELECT 1 FROM agent_pilots ap WHERE ap.project=projects.slug AND ap.enabled=1)";
  const [state]=await io.rows(`SELECT revision,document,${tracking} AS tracking
    FROM projects WHERE ${scope}`,keys);
  if(!state)throw Error("Active plan and owner required");
  const {repo,fresh}=await readMerges(io,target,read,until);
  const statements=[];
  let revision=state.revision;
  if(fresh.length&&state.tracking){
    // Preserve merge receipts and cadence. Only the supervised manager can
    // turn explicit requests into work tasks on enrolled projects.
    for(const event of fresh)statements.push({
      sql:`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
        SELECT slug,?,revision,?,? FROM projects WHERE ${scope} AND ${tracking} AND revision=?
        ON CONFLICT(project,event_key) DO NOTHING`,
      params:[event.key,stamp,JSON.stringify(event.details),...keys,state.revision]});
  }else if(fresh.length){
    const document=applyMerges(state.document,fresh,target);
    revision=crypto.randomUUID();
    statements.push({sql:`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
      WHERE ${scope} AND NOT ${tracking} AND revision=? RETURNING revision`,
      params:[document,revision,source,stamp,...keys,state.revision]},appendEvents(target.slug,revision,fresh));
  }
  statements.push({sql:`INSERT INTO plan_sync(project,checked_at)
    SELECT slug,? FROM projects WHERE ${scope} AND revision=? AND ${tracking}=?
    ON CONFLICT(project) DO UPDATE SET checked_at=max(checked_at,excluded.checked_at) RETURNING project`,
    params:[stamp,...keys,revision,state.tracking]});
  if(target.failed||repo!==target.repo)statements.push({sql:`UPDATE plan_github SET repo=?,failed_at=NULL
    WHERE project=? AND version=? AND enabled=1 AND changes()=1 RETURNING project`,params:[repo,target.slug,target.version]});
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
  // One public GitHub API lookup and one contents request per tick across both aliases.
  let workspaceFeed;
  const read=name=>workspaceName(name)?(workspaceFeed??=publicFeed(name)):publicFeed(name);
  for(const target of targets){
    try{await importFeed(io,target,owner,read)}
    catch{
      await io.rows(`UPDATE plan_github SET failed_at=? WHERE project=? AND version=? AND enabled=1 AND repo=?`,
        [new Date().toISOString(),target.slug,target.version,target.repo]);
    }
  }
}
