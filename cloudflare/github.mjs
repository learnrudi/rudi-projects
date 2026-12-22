import {bounds,sectionNames,validatePlan} from "../src/plan.mjs";
import {appendEvents,connection,connections} from "./activity.mjs";

export const cadence="*/15 * * * *";
const source="github-merge-sync";

function mergeEvent(pr,target){
  const {repo,repoId,branch}=target;
  const {number,merge_commit_sha:commit,merged_at:merged}=pr;
  if(!Number.isSafeInteger(number)||number<1||typeof pr.title!=="string"||pr.title.length>512||
    typeof commit!=="string"||!/^[0-9a-f]{40}$/.test(commit)||typeof merged!=="string"||
    !Number.isFinite(Date.parse(merged)))throw Error("Unexpected GitHub merge");
  const title=pr.title.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu," ").trim();
  if(!title)throw Error("Missing pull request title");
  return {key:"github:"+repoId+":"+number,
    details:{kind:"merge",repo,branch,number,title,merged,commit,url:"https://github.com/"+repo+"/pull/"+number}};
}

async function readMerges(target,request){
  // The public feed contains the full merge history. A cached copy, an outage
  // or a delayed publication must never advance a time cutoff past a merge.
  const url="https://raw.githubusercontent.com/"+target.repo+"/refs/heads/merge-feed/merges.json";
  const response=await request(url,{redirect:"manual",signal:AbortSignal.timeout(15000),
    headers:{"User-Agent":"RUDI-Projects-sync",Accept:"application/json"}});
  if(!response.ok)throw Error("Merge feed unavailable ("+response.status+")");
  const feed=await response.json();
  if(feed?.version!==1||feed.repo!==target.repo||feed.repoId!==target.repoId||
    feed.branch!==target.branch||!Array.isArray(feed.merges)||!feed.merges.length)
    throw Error("Unexpected merge feed");
  const found=new Map();
  for(const pr of feed.merges){
    const event=mergeEvent(pr,target);
    if(Date.parse(event.details.merged)<=Date.parse(target.after))continue;
    if(found.has(event.key))throw Error("Duplicate merge record");
    found.set(event.key,event);
  }
  return [...found.values()].sort((a,b)=>a.details.merged.localeCompare(b.details.merged)||a.details.number-b.details.number);
}

function short(text){
  return text.length<=120?text:text.slice(0,119).toWellFormed()+"…";
}

export function applyMerges(document,events,target){
  // Edit only schedule and link metadata. D1 stores immutable R2 references,
  // while validatePlan expects file bytes. Leave those records untouched.
  const plan=JSON.parse(document);
  const group="GitHub merges";
  const sections=sectionNames(plan);
  if(!sections.includes(group))plan.sections=[...sections,group];
  const library=plan.library??={items:[],folders:[]};
  let folder=library.folders.find(f=>f.toLowerCase()==="github");
  if(!folder){folder="GitHub";library.folders.push(folder)}
  const dates=new Intl.DateTimeFormat("en-CA",{timeZone:target.timeZone,year:"numeric",month:"2-digit",day:"2-digit"});
  for(const {details:pr} of events){
    const date=dates.format(new Date(pr.merged));
    if(date>bounds(plan)[1])plan.endDate=date;
    const id="pr-"+pr.number,link="merge-"+pr.number;
    if(plan.tasks.some(t=>t.id===id)||library.items.some(d=>d.id===link||d.url===pr.url))
      throw Error("Existing task or link needs reconciliation");
    plan.tasks.push({id,name:short(pr.title),group,lead:"",assignee:"",start:date,end:date,completedOn:date,
      status:"Done",kind:"work",needs:[],notes:"Merged #"+pr.number+" into "+pr.branch+" on "+pr.merged+". "+pr.url+" · "+pr.commit});
    library.items.push({id:link,title:short("#"+pr.number+" · "+pr.title),type:"Pull request",folder,url:pr.url});
  }
  validatePlan({...plan,library:{...library,items:library.items.filter(item=>!item.filename)}});
  const value=JSON.stringify(plan);
  if(new TextEncoder().encode(value).length>1800000)throw Error("Plan metadata limit reached");
  return value;
}

const member=`EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND enabled=1 AND role='owner')`;
const scope=`slug=? AND client=? AND active=1 AND ${member}`;
export async function sync(io,target,owner,request=fetch,preview=false){
  const keys=[target.slug,target.client,owner];
  const stamp=new Date().toISOString();
  const [state]=await io.rows(`SELECT revision,document
    FROM projects WHERE ${scope} AND json_extract(document,'$.type')='project'`,keys);
  if(!state)throw Error("Active plan and owner required");
  const events=await readMerges(target,request);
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
  if(controller.cron!==cadence)return;
  for(const target of connections){
    if(target.repo&&connection(env,target.slug)===target)await sync(database(env.DB),target,env.WORKSPACE_OWNER);
  }
}
