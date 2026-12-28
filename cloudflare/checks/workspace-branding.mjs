import assert from "node:assert/strict";
import test from "node:test";
import {syncLabels} from "../workspace-branding.mjs";
import {workspaceLabel,ownerLabel,guestLabel} from "../access-names.mjs";

const state={app:"a",policy:"b",workspaceApp:"c",workspacePolicy:"d"};
const guest={app:"e",policy:"f"};
const host="rudi-projects.learnrudi.com";

function fixture(){
  const resource={},writes=[];
  for(const [id,rule,path,name] of [
    ["a","b","","RUDI Projects pilot"],["c","d","/workspace","RUDI Projects online workspace"],
    ["e","f","/shared","RUDI Projects shared guests"]]){
    resource[id]={id,name,type:"self_hosted",domain:host+path,aud:"audience-"+id,session_duration:"8h",
      app_launcher_visible:false,allowed_idps:["pin"],policies:[{id:rule,precedence:1}],
      destinations:[{type:"public",uri:host+path}]};
    resource[rule]={id:rule,name:rule==="b"?name+" owner":name,decision:"allow",include:[{example:rule}],exclude:[],require:[]};
  }
  resource.c.destinations.push({type:"public",uri:"workspace.learnrudi.com"});
  const ctx={resource,writes};
  async function api(path,options){
    const [,,type,id,suffix]=path.split("/");
    if(!id)return structuredClone(Object.values(resource).filter(x=>!!x.aud===type.startsWith("apps")));
    if(suffix==="usage")return {apps:Object.values(resource).filter(app=>app.policies?.[0].id===id),cross_account:[]};
    if(options){
      assert.equal(options.method,"PUT");
      assert.equal(options.body.aud,undefined);
      assert.equal(options.body.id,undefined);
      if(ctx.stop===id)throw Error("interrupted");
      writes.push(id);
      const before=resource[id];
      Object.assign(before,options.body);
      ctx.after?.(id,resource);
    }
    return structuredClone(resource[id]);
  }
  ctx.run=apply=>syncLabels(api,state,guest,apply);
  return ctx;
}

test("plan without writes, relabel all three existing pairs, preserve settings and retry without writes",async()=>{
  const f=fixture(),expected=structuredClone(f.resource);
  assert.deepEqual(await f.run(false),{checked:6,pending:6,renamed:0});
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(await f.run(true),{checked:6,pending:0,renamed:6});
  for(const [id,name] of Object.entries({a:ownerLabel,b:ownerLabel,c:workspaceLabel,d:workspaceLabel,e:guestLabel,f:guestLabel}))
    expected[id].name=name;
  assert.deepEqual(f.resource,expected);
  await f.run(true);
  assert.equal(f.writes.length,6);
});

test("stop before writes on an unknown name, destination, rule, reuse or collision",async()=>{
  for(const change of [r=>r.f.name="unrelated",r=>r.c.destinations.pop(),r=>r.e.domain=host,r=>r.d.decision="bypass",
    r=>r.g={id:"g",name:workspaceLabel,aud:"other"},r=>r.g={id:"g",policies:[{id:"f"}]}]){
    const f=fixture();
    change(f.resource);
    await assert.rejects(f.run(true));
    assert.deepEqual(f.writes,[]);
  }
});

test("a partial rename can resume and a concurrent change stops further writes",async()=>{
  const f=fixture();
  f.stop="a";
  await assert.rejects(f.run(true),/interrupted/);
  f.stop=null;
  assert.equal((await f.run(true)).renamed,4);
  assert.equal(new Set(f.writes).size,6);
  for(const id of ["c","d"]){
    const next=fixture();
    next.after=(_,r)=>r[id].extra="new setting";
    await assert.rejects(next.run(true),/Access/);
    assert.deepEqual(next.writes,["c"]);
  }
});
