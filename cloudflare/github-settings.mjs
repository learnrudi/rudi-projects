import {hosted} from "./activity.mjs";
import {workspaceName,currentRepository,repositoryPath,workspaceRepoId} from "./workspace-repository.mjs";

export function repository(value){
  if(typeof value!=="string")return;
  const name=value.trim().replace(/^https:\/\/github\.com\//i,"").replace(/\/$/,"").replace(/\.git$/i,"");
  if(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(name)&&!name.endsWith("/.")&&!name.includes(".."))return name;
}

function mergeEvent(pr,target){
  const {repo,repoId,branch}=target;
  const {number,merge_commit_sha:commit,merged_at:merged}=pr;
  if(!Number.isSafeInteger(number)||number<1||typeof pr.title!=="string"||pr.title.length>512||
    typeof commit!=="string"||!/^[0-9a-f]{40}$/.test(commit)||typeof merged!=="string"||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(merged)||!Number.isFinite(Date.parse(merged))||
    new Date(merged).toISOString()!==merged.slice(0,-1)+".000Z")throw Error("Unexpected GitHub merge");
  const title=pr.title.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu," ").trim();
  if(!title)throw Error("Missing pull request title");
  return {key:"github:"+repoId+":"+number,
    details:{kind:"merge",repo,branch,number,title,merged,commit,url:"https://github.com/"+repo+"/pull/"+number}};
}

async function readFeed(response){
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let text="",size=0;
  for await(const bytes of response.body){
    size+=bytes.byteLength;
    if(size>4_000_000)throw Error("Feed too large");
    text+=decoder.decode(bytes,{stream:true});
  }
  return JSON.parse(text+decoder.decode());
}

async function requestJSON(request,url,accept="application/json"){
  const response=await request(url,{redirect:"manual",signal:AbortSignal.timeout(15000),
    headers:{"User-Agent":"RUDI-Projects-sync",Accept:accept}});
  if(!response.ok||response.redirected)throw Error("Merge feed unavailable ("+response.status+")");
  return readFeed(response);
}

async function resolveFeed(name,request){
  if(!workspaceName(name)){
    const url="https://raw.githubusercontent.com/"+name+"/refs/heads/merge-feed/merges.json";
    const feed=await requestJSON(request,url);
    if(feed.repoId===workspaceRepoId||typeof feed.repo!=="string"||feed.repo.toLowerCase()!==name.toLowerCase())
      throw Error("Unexpected merge feed");
    return feed;
  }
  // Read both resources by ID. The last published file can still use the prior name.
  const root="https://api.github.com/"+repositoryPath;
  const repo=currentRepository(await requestJSON(request,root));
  const feed=await requestJSON(request,root+"/contents/merges.json?ref=merge-feed","application/vnd.github.raw+json");
  if(feed.repoId!==workspaceRepoId||!workspaceName(feed.repo)||feed.branch!=="main"||!feed.merges?.length)
    throw Error("Unexpected merge feed");
  return {...feed,repo};
}

export async function publicFeed(name,request=fetch){
  if(!name||repository(name)!==name)throw Error("Invalid repository");
  const feed=await resolveFeed(name,request);
  const {version,repo,repoId,branch,merges}=feed;
  if(version!==1||
    !Number.isSafeInteger(repoId)||repoId<1||typeof branch!=="string"||!branch||branch.length>255||
    /[\s\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(branch)||branch==="merge-feed"||
    !Array.isArray(merges)||merges.length>20000)throw Error("Unexpected merge feed");
  const found=new Set();
  const events=merges.map(pr=>{
    const event=mergeEvent(pr,feed);
    if(found.has(event.key))throw Error("Duplicate merge record");
    found.add(event.key);
    return event;
  });
  return {repo,repoId,branch,events};
}

const allowed=`FROM projects p JOIN members m ON p.slug=m.project
  WHERE p.slug=? AND p.client=? AND p.active=1 AND m.email=? AND m.role='owner' AND m.enabled=1
    AND json_extract(p.document,'$.type')='project'`;

async function readSettings(db,keys){
  return db.prepare(`SELECT p.revision,g.version,g.enabled,g.repo,g.repo_id AS repoId,g.branch,
      g.start_at AS start,g.failed_at AS failed,s.checked_at AS checked
    FROM (SELECT p.slug,p.revision ${allowed}) p
    LEFT JOIN plan_github g ON g.project=p.slug LEFT JOIN plan_sync s ON s.project=p.slug`).bind(...keys).first();
}

function identity({repo,repoId,branch}){
  return {repo,repoId,branch};
}

async function setConnection(db,keys,state,feed){
  const [slug,,owner]=keys;
  const stamp=new Date().toISOString(),version=crypto.randomUUID();
  const details={kind:feed?"connect":"disconnect",...identity(feed||state)};
  // Match the version observed by the user and check membership again after
  // the feed request. Keep a disabled row so a later release cannot opt in again.
  const result=await db.batch([
    db.prepare(`INSERT INTO plan_github(project,owner,repo,repo_id,branch,start_at,version,enabled)
      SELECT p.slug,?,?,?,?,?,?,? ${allowed} AND p.revision=?
        AND (SELECT version FROM plan_github WHERE project=p.slug) IS ?
      ON CONFLICT(project) DO UPDATE SET owner=excluded.owner,repo=excluded.repo,repo_id=excluded.repo_id,
        branch=excluded.branch,start_at=excluded.start_at,version=excluded.version,enabled=excluded.enabled,failed_at=NULL
      RETURNING project`).bind(owner,details.repo,details.repoId,details.branch,stamp,version,Number(!!feed),
        ...keys,state.revision,state.version),
    db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
      SELECT ?,?,?,?,? WHERE changes()=1`).bind(slug,"connection:"+version,state.revision,stamp,JSON.stringify(details)),
    db.prepare("DELETE FROM plan_sync WHERE project=? AND changes()=1").bind(slug)
  ]);
  return {status:result[0].results.length?200:409};
}

export async function githubSettings(env,actor,slug,input){
  if(!hosted(env)||actor.email!==env.WORKSPACE_OWNER)return {status:403};
  const keys=[slug,env.CLIENT,actor.email];
  const state=await readSettings(env.DB,keys);
  if(!state)return {status:403};
  if(input===undefined){
    const {version,start,checked,failed}=state;
    return {status:200,data:{version,connection:state.enabled?{...identity(state),start,checked,failed}:null}};
  }
  if(input?.version!==state.version)return {status:409};
  if(input.action==="disconnect"&&state.enabled)return setConnection(env.DB,keys,state,null);
  const name=repository(input.repo);
  if(state.enabled||!name||!["check","connect"].includes(input.action))return {status:400};
  let feed;
  try{feed=await publicFeed(name)}catch{return {status:422}}
  if(input.action==="check")return {status:200,data:identity(feed)};
  if(input.repoId!==feed.repoId||input.branch!==feed.branch)return {status:409};
  return setConnection(env.DB,keys,state,feed);
}
