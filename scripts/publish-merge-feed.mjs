import {readFileSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";
import {pathToFileURL} from "node:url";

const repo="learnrudi/rudi-projects";
const repoId=1502514107;
const branch="main";
const ref="heads/merge-feed";
const path="merges.json";
const hash=value=>typeof value==="string"&&/^[a-f0-9]{40}$/.test(value);

async function github(route,method="GET",body){
  const response=await fetch("https://api.github.com/repos/"+repo+route,{
    method,redirect:"error",signal:AbortSignal.timeout(30000),
    headers:{Authorization:"Bearer "+process.env.GITHUB_TOKEN,"User-Agent":"RUDI-merge-feed",
      Accept:"application/vnd.github+json","Content-Type":"application/json"},
    body:body&&JSON.stringify(body)
  });
  if(response.status===404&&route==="/git/ref/"+ref)return null;
  if(!response.ok)throw Error("GitHub "+method+" "+route+" failed ("+response.status+")");
  return response.json();
}

export async function collect(api){
  const project=await api("");
  if(project.id!==repoId||project.full_name!==repo||project.private!==false||project.default_branch!==branch)
    throw Error("Expected the public Projects repository");
  const merges=[];
  const seen=new Set();
  for(let page=1;;page++){
    const rows=await api("/pulls?state=closed&base=main&sort=created&direction=asc&per_page=100&page="+page);
    if(!Array.isArray(rows))throw Error("Invalid GitHub response");
    for(const pr of rows){
      const {number,title,merged_at,merge_commit_sha}=pr;
      if(merged_at===null)continue;
      if(pr.base?.repo?.id!==repoId||pr.base.repo.full_name!==repo||pr.base.ref!==branch||
        pr.state!=="closed"||!Number.isSafeInteger(number)||number<1||seen.has(number)||
        typeof title!=="string"||!title.trim()||!hash(merge_commit_sha)||
        typeof merged_at!=="string"||!Number.isFinite(Date.parse(merged_at)))throw Error("Unexpected merge record");
      seen.add(number);
      // Allowlist the public fields. Never copy a PR body, contributor profile or workflow payload.
      merges.push({number,title,merged_at,merge_commit_sha});
    }
    if(rows.length<100)break;
  }
  if(!merges.length)throw Error("Refusing to publish empty history");
  merges.sort((a,b)=>a.number-b.number);
  return {version:1,repo,repoId,branch,merges};
}

async function previous(api){
  const head=await api("/git/ref/"+ref);
  if(!head)return null;
  if(head.ref!=="refs/"+ref||head.object?.type!=="commit"||!hash(head.object.sha))throw Error("Unexpected feed ref");
  const sha=head.object.sha;
  const listing=await api("/git/trees/"+sha);
  const [file]=listing.tree;
  if(listing.truncated||listing.tree.length!==1||file.path!==path||file.type!=="blob"||!hash(file.sha))
    throw Error("Unexpected feed branch contents");
  const blob=await api("/git/blobs/"+file.sha);
  const feed=JSON.parse(Buffer.from(blob.content,"base64").toString("utf8"));
  if(feed.repo!==repo||feed.repoId!==repoId||feed.branch!==branch||feed.version!==1||!Array.isArray(feed.merges))
    throw Error("Unexpected feed identity");
  return {sha,feed};
}

export async function publish(api,expectedNumber){
  const last=await previous(api);
  let feed=await collect(api);
  // A push event can arrive before the corresponding PR appears in closed results.
  for(let attempt=0;expectedNumber&&!feed.merges.some(pr=>pr.number===expectedNumber);attempt++){
    if(attempt>=4)throw Error("New merge not visible yet. Rerun this workflow.");
    await delay(5000);
    feed=await collect(api);
  }
  const byNumber=new Map(feed.merges.map(pr=>[pr.number,pr.merge_commit_sha]));
  if(last?.feed.merges.some(pr=>byNumber.get(pr.number)!==pr.merge_commit_sha))
    throw Error("Incomplete or conflicting merge history");
  if(JSON.stringify(last?.feed)===JSON.stringify(feed))return "Feed is current";
  const content=JSON.stringify(feed,null,2)+"\n";
  const tree=await api("/git/trees","POST",{tree:[{path,mode:"100644",type:"blob",content}]});
  if(!hash(tree.sha))throw Error("Invalid tree");
  const commit=await api("/git/commits","POST",{message:"Publish "+feed.merges.length+" merged pull requests",
    tree:tree.sha,parents:last?[last.sha]:[]});
  if(!hash(commit.sha))throw Error("Invalid commit");
  if(last)await api("/git/refs/"+ref,"PATCH",{sha:commit.sha,force:false});
  else await api("/git/refs","POST",{ref:"refs/"+ref,sha:commit.sha});
  if((await api("/git/ref/"+ref))?.object?.sha!==commit.sha)throw Error("Feed publication unconfirmed");
  return "Published "+feed.merges.length+" merges";
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_REF!=="refs/heads/main"||
    !process.env.GITHUB_TOKEN||!["push","workflow_dispatch"].includes(process.env.GITHUB_EVENT_NAME))
    throw Error("Only run on the trusted main workflow");
  const event=JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH,"utf8"));
  const number=/^Merge pull request #(\d+) /.exec(event.head_commit?.message??"")?.[1];
  console.log(await publish(github,Number(number)));
}
