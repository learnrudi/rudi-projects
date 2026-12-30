import test from "node:test";
import assert from "node:assert/strict";
import {collect,publish,destination} from "../scripts/publish-merge-feed.mjs";

const project={id:1502514107,full_name:"learnrudi/rudi-projects",private:false,default_branch:"main"};
const branch="refs/heads/merge-feed";
const head="1".repeat(40),tree="2".repeat(40),blob="3".repeat(40);
function pull(number){
  return {number,state:"closed",title:"Public title "+number,base:{repo:project,ref:"main"},
    merge_commit_sha:"a".repeat(40),merged_at:"2026-12-22T06:21:15Z",
    body:"excluded body",user:{login:"excluded login"}};
}
function remote(){
  let commit,content,repository=project;
  const rows=[pull(24),{...pull(23),merged_at:null},pull(22)];
  const writes=[];
  async function api(route,method="GET",input){
    if(method!=="GET")writes.push({route,method,input});
    if(route==="")return repository;
    if(route.startsWith("/pulls?"))return rows;
    if(route==="/git/ref/heads/merge-feed")return commit?{ref:branch,object:{sha:commit,type:"commit"}}:null;
    if(route==="/git/trees/"+commit)return {tree:[{path:"merges.json",type:"blob",sha:blob}]};
    if(route==="/git/blobs/"+blob)return {content:Buffer.from(content).toString("base64")};
    if(route==="/git/trees"){
      assert.equal(input.tree.length,1);
      assert.equal(input.tree[0].path,"merges.json");
      content=input.tree[0].content;
      return {sha:tree};
    }
    if(route==="/git/commits"){
      assert.equal(input.tree,tree);
      assert.deepEqual(input.parents,commit?[commit]:[]);
      return {sha:commit?"4".repeat(40):head};
    }
    if(route==="/git/refs"){
      assert.equal(input.ref,branch);
      assert.equal(method,"POST");
    }else{
      assert.equal(route,"/git/refs/heads/merge-feed");
      assert.equal(method,"PATCH");
      assert.equal(input.force,false);
    }
    commit=input.sha;
  }
  function rename(full_name){
    repository={...repository,full_name};
    for(const pr of rows)pr.base={...pr.base,repo:repository};
    const env={GITHUB_REPOSITORY:full_name,GITHUB_REPOSITORY_ID:String(repository.id),
      GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"push"};
    return destination(env,{repository});
  }
  return {api,rows,writes,rename,read:()=>JSON.parse(content)};
}

test("feed creates only its data branch, omits private fields and unmerged PRs, then fast-forwards",async()=>{
  const {api,rows,writes,read}=remote();
  await publish(api,24);
  assert.deepEqual(read().merges.map(r=>r.number),[22,24]);
  assert.doesNotMatch(JSON.stringify(writes),/excluded/);
  assert.equal(await publish(api,24),"Feed is current");
  assert.equal(writes.length,3);
  rows.push(pull(25));
  await publish(api,25);
  assert.deepEqual(read().merges.map(r=>r.number),[22,24,25]);
  rows.pop();
  await assert.rejects(publish(api),/Incomplete/);
  assert.equal(writes.length,6);
});

test("publisher refuses changed identity, private repos and conflicting or incomplete results",async()=>{
  const {api,rows,writes}=remote();
  await assert.rejects(collect(()=>({...project,private:true})),/public/);
  await assert.rejects(collect(()=>({...project,id:0})),/public/);
  rows.push(pull(24));
  await assert.rejects(publish(api),/Unexpected merge/);
  rows.splice(0,rows.length);
  await assert.rejects(publish(api),/empty/);
  assert.equal(writes.length,0);
});

test("full history includes earlier PRs merged late and spans multiple pages",async()=>{
  const data=await collect(route=>{
    if(!route)return project;
    if(route.endsWith("&page=1"))return Array.from({length:100},(_,i)=>pull(i+2));
    assert.ok(route.endsWith("&page=2"));
    return [pull(1)];
  });
  assert.equal(data.merges.length,101);
  assert.equal(data.merges[0].number,1);
});

test("Workspace rename fast-forwards the same history, survives retry and can roll back",async()=>{
  const {api,rows,writes,rename,read}=remote();
  const next="learnrudi/rudi-workspace";
  await assert.rejects(publish(api,24,rename(next)),/Missing original/);
  await publish(api,24,rename(project.full_name));
  const original=read();
  rows.push(pull(25));
  const target=rename(next);
  // An older merged PR can still report its original full name.
  rows[0].base.repo={...project,id:42};
  await assert.rejects(publish(api,25,target),/Unexpected merge record/);
  rows[0].base.repo=project;
  const previous=rows[0].merge_commit_sha;
  rows[0].merge_commit_sha="c".repeat(40);
  await assert.rejects(publish(api,25,target),/conflicting/);
  rows[0].merge_commit_sha=previous;
  const removed=rows.shift();
  await assert.rejects(publish(api,25,target),/Incomplete/);
  rows.unshift(removed);
  assert.equal(writes.length,3);
  await publish(api,25,target);
  assert.equal(read().repo,next);
  assert.deepEqual(read().merges.slice(0,2),original.merges);
  assert.equal(await publish(api,25,target),"Feed is current");
  assert.equal(writes.length,6);
  const renamed=read();
  await publish(api,25,rename(project.full_name));
  assert.deepEqual(read(),{...renamed,repo:project.full_name});
});

test("only the original ID on main may publish under either Workspace name",()=>{
  for(const full_name of [project.full_name,"learnrudi/rudi-workspace"]){
    for(const patch of [{id:999},{default_branch:"next"},{fork:true},{full_name:"learnrudi/other"},
      {full_name:full_name.toUpperCase(),id:999}]){
      const repository={...project,full_name,...patch};
      const env={GITHUB_REPOSITORY:repository.full_name,GITHUB_REPOSITORY_ID:String(repository.id),
        GITHUB_REF:"refs/heads/"+repository.default_branch,GITHUB_EVENT_NAME:"workflow_dispatch"};
      assert.throws(()=>destination(env,{repository}));
    }
  }
});

test("copied publisher binds to the Actions repository and default branch, including a first empty feed",async()=>{
  const repository={id:42,full_name:"Example/Product",default_branch:"stable/v2",private:false};
  const env={GITHUB_REPOSITORY:repository.full_name,GITHUB_REPOSITORY_ID:"42",GITHUB_REF:"refs/heads/stable/v2",GITHUB_EVENT_NAME:"push"};
  const target=destination(env,{repository});
  for(const change of [{id:24},{private:true},{full_name:"Other/Repo"},{default_branch:"other"}])
    assert.throws(()=>destination(env,{repository:{...repository,...change}}));
  for(const change of [{GITHUB_EVENT_NAME:"pull_request"},{GITHUB_REF:"refs/heads/merge-feed"}])
    assert.throws(()=>destination({...env,...change},{repository}));
  const {api,rows,read}=remote();
  const request=(route,...args)=>{
    if(route==="")return repository;
    if(route.startsWith("/pulls?"))assert.match(route,/base=stable%2Fv2&/);
    return api(route,...args);
  };
  rows.length=0;
  await publish(request,null,target);
  assert.deepEqual(read(),{version:1,...target,merges:[]});
  rows.push({...pull(1),base:{repo:repository,ref:repository.default_branch}});
  await publish(request,1,target);
  assert.equal(read().merges[0].number,1);
  rows.length=0;
  await assert.rejects(publish(request,null,target),/Incomplete/);
});
