import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {currentRepository,repositoryPath,workspaceRepoId as repoId} from "./workspace-repository.mjs";

export const hash=value=>createHash("sha256").update(value).digest("hex");
const run=(name,args)=>execFileSync(name,args,{stdio:["ignore","pipe","ignore"],timeout:60000,maxBuffer:8_000_000});
function github(path,binary=false){
  const result=run("gh",["api","--hostname","github.com",repositoryPath+path]);
  return binary?result:JSON.parse(result);
}

export function mainHead(get=github){
  currentRepository(get(""));
  const head=get("/git/ref/heads/main");
  if(head.ref!=="refs/heads/main"||head.object?.type!=="commit"||!/^[0-9a-f]{40}$/.test(head.object.sha))
    throw Error("Unverified main branch");
  return head.object.sha;
}

export function approvedRun(sha,get=github){
  const repo=currentRepository(get(""));
  const matches=value=>value?.id===repoId&&value.full_name===repo;
  const merges=get("/commits/"+sha+"/pulls").filter(pr=>pr.merged_at&&pr.merge_commit_sha===sha&&
    pr.base?.ref==="main"&&matches(pr.base.repo));
  if(merges.length!==1)throw Error("A merged main PR is required");
  const [ci]=get("/actions/workflows/projects.yml/runs?branch=main&event=push&head_sha="+sha).workflow_runs;
  if(!ci||ci.status!=="completed"||ci.conclusion!=="success"||ci.event!=="push"||ci.path!==".github/workflows/projects.yml"||
    ci.head_branch!=="main"||ci.head_sha!==sha||!matches(ci.repository)||!matches(ci.head_repository))
    throw Error("Waiting for passing main CI");
  const jobs=get("/actions/runs/"+ci.id+"/jobs?per_page=100").jobs;
  for(const name of ["Test and verify standalone editor",...[1,2,3].map(n=>"Browser checks ("+n+" of 3)"),"Package tested web Worker"]){
    if(!jobs.some(job=>job.name===name&&job.conclusion==="success"&&job.head_sha===sha))
      throw Error("Required CI check missing");
  }
  return ci.id;
}

export function readArchive(zip,digest,sha,schema){
  if("sha256:"+hash(zip)!==digest)throw Error("Staging archive digest mismatch");
  const dir=mkdtempSync(join(tmpdir(),"workspace-stage-"));
  const file=join(dir,"build.zip");
  writeFileSync(file,zip,{flag:"wx",mode:0o600});
  try{
    const read=name=>run("/usr/bin/unzip",["-p",file,name]).toString("utf8");
    const candidate=JSON.parse(read("candidate.json"));
    const source=read("worker.mjs");
    if(candidate.sha!==sha||candidate.digest!==hash(source)||!source||candidate.schema!==schema)
      throw Error("Unexpected commit, Worker or schema. Review staging setup.");
    return {sha,source,digest:candidate.digest};
  }finally{unlinkSync(file);rmdirSync(dir)}
}

export function candidate(sha,schema,get=github){
  const id=approvedRun(sha,get);
  const {artifacts,total_count:count}=get("/actions/runs/"+id+"/artifacts?name=workspace-web");
  const [item]=artifacts;
  if(count!==1||item.name!=="workspace-web"||item.expired||item.workflow_run?.id!==id||
    item.workflow_run.repository_id!==repoId||item.workflow_run.head_repository_id!==repoId||
    item.workflow_run.head_sha!==sha||!Number.isSafeInteger(item.id))throw Error("Expected one tested artifact");
  return {...readArchive(get("/actions/artifacts/"+item.id+"/zip",true),item.digest,sha,schema),run:id};
}
