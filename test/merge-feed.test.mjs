import test from "node:test";
import assert from "node:assert/strict";
import {collect,publish} from "../scripts/publish-merge-feed.mjs";

const project={id:1502514107,full_name:"learnrudi/rudi-projects",private:false,default_branch:"main"};
const branch="refs/heads/merge-feed";
const head="1".repeat(40),tree="2".repeat(40),blob="3".repeat(40);
function pull(number){
  return {number,state:"closed",title:"Public title "+number,base:{repo:project,ref:"main"},
    merge_commit_sha:"a".repeat(40),merged_at:"2026-12-22T06:21:15Z",
    body:"excluded body",user:{login:"excluded login"}};
}
function remote(){
  let commit,content;
  const rows=[pull(24),{...pull(23),merged_at:null},pull(22)];
  const writes=[];
  async function api(route,method="GET",input){
    if(method!=="GET")writes.push({route,method,input});
    if(route==="")return project;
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
  return {api,rows,writes,read:()=>JSON.parse(content)};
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
