import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
test("CLI and MCP see the same workspace",t=>{
 const dir=mkdtempSync(join(tmpdir(),"rudi-cli-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 function execute(command,input){
   const result=spawnSync(process.execPath,["scripts/projects.mjs",command,"--dir",dir],{encoding:"utf8",input});
   assert.equal(result.status,0,result.stderr);
   return result.stdout.trim().split("\n").map(line=>JSON.parse(line));
 }
 const [created]=execute("create",JSON.stringify({id:"test",type:"campaign",name:"Demo",month:"2027-01"}));
 const requests=[["initialize",{protocolVersion:"2025-06-18"}],["notifications/initialized",{}],["tools/list",{}],
 ["tools/call",{name:"projects_member",arguments:{id:"test",revision:created.revision,member:{type:"human",name:"Ari"}}}]];
 const replies=execute("mcp",requests.map(([method,params],i)=>JSON.stringify({jsonrpc:"2.0",id:i===1?undefined:i,method,params})).join("\n")+"\n");
 for(const action of ["link","prospects","prospect","sequences","sequence","pipeline","move","analytics","deliverables","deliverable"])
   assert.ok(replies[1].result.tools.some(t=>t.name==="projects_"+action),action);
 assert.equal(replies[2].result.isError,undefined);
 const {team}=execute("read",'{"id":"test"}')[0].plan;
 assert.deepEqual(team.map(m=>m.name),["Initiative Manager","Ari"]);
 assert.equal(team[0].supervisor,"");
});
test("MCP lists and updates one registered plan without exposing another directory",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-mcp-home-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const config=join(home,".config","rudi-projects");
  mkdirSync(config,{recursive:true});
  const root=join(home,"internal"),app=join(home,"product"),client=join(home,"client");
  for(const folder of [root,app,client])mkdirSync(folder);
  const id="music";
  function cli(command,dir,input,flags=[]){
    const r=spawnSync(process.execPath,["scripts/projects.mjs",command,...flags,"--dir",dir],
      {env:{...process.env,HOME:home},input,encoding:"utf8"});
    assert.equal(r.status,0,r.stderr);
    return r.stdout.trim().split("\n").map(line=>JSON.parse(line));
  }
  const create=(folder,id,name)=>cli("create",folder,JSON.stringify({id,type:"project",name,month:"2026-12"}))[0];
  const {revision}=create(app,id,"Music");
  create(app,"private","Other");
  const isolated=create(client,id,"Unrelated");
  writeFileSync(join(config,"locations.json"),JSON.stringify({[root]:{[id]:app}}));
  const requests=[["list",{}],["brief",{id,revision,name:"Edited"}],["read",{id}]];
  const replies=cli("mcp",root,requests.map(([action,args],i)=>JSON.stringify({
    jsonrpc:"2.0",id:i+1,method:"tools/call",params:{name:"projects_"+action,arguments:args}
  })).join("\n")+"\n",["--registered"]).map(r=>JSON.parse(r.result.content[0].text));
  assert.deepEqual(replies[0],[{id,name:"Music",revision,type:"project"}]);
  assert.equal(replies[2].plan.name,"Edited");
  const direct=dir=>cli("read",dir,JSON.stringify({id}),["--direct"])[0];
  assert.equal(direct(app).revision,replies[2].revision);
  assert.equal(direct(client).revision,isolated.revision);
});

test("an explicit directory alone never opts CLI or MCP into another owner's plans",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-scoped-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const config=join(home,".config","rudi-projects"),a=join(home,"a"),b=join(home,"b");
  for(const dir of [config,a,b])mkdirSync(dir,{recursive:true});
  function invoke(action,dir,request,flags=[]){
    const r=spawnSync(process.execPath,["scripts/projects.mjs",action,"--dir",dir,...flags],
      {env:{...process.env,HOME:home},encoding:"utf8",input:JSON.stringify(request)+"\n"});
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  }
  const id="elsewhere";
  invoke("create",b,{id,type:"project",name:"Another owner",month:"2026-12"});
  writeFileSync(join(config,"locations.json"),JSON.stringify({[a]:{[id]:b}}));
  const list={jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"projects_list",arguments:{}}};
  assert.deepEqual(invoke("list",a,{}),[]);
  assert.deepEqual(JSON.parse(invoke("mcp",a,list).result.content[0].text),[]);
  assert.equal(invoke("list",a,{},["--registered"])[0].id,id);
});

function hostSession(home){
  const env={...process.env,HOME:home};
  delete env.RUDI_PROJECTS_DIR;
  const input=["initialize","tools/list","tools/call"].map((method,id)=>JSON.stringify({
    jsonrpc:"2.0",id:id+1,method,params:{name:"projects_list",arguments:{}}
  })).join("\n")+"\n";
  const result=spawnSync(process.execPath,["scripts/projects.mjs","mcp"],{env,input,encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  return result.stdout.trim().split("\n").map(line=>JSON.parse(line).result);
}

test("an unconfigured host can index tools without gaining workspace access",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-empty-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const [hello,listing,result]=hostSession(home);
  assert.equal(hello.serverInfo.version,JSON.parse(readFileSync("manifest.json")).version);
  assert.ok(listing.tools.some(tool=>tool.name==="projects_read"));
  assert.equal(result.isError,true);
  assert.match(result.content[0].text,/workspace/i);
});

test("host profile selects one workspace with explicit registration opt-in",t=>{
  const home=mkdtempSync(join(tmpdir(),"rudi-profile-"));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const config=join(home,".config","rudi-projects"),dir=join(home,"scope"),other=join(home,"other");
  for(const folder of [config,dir,other])mkdirSync(folder,{recursive:true});
  const id="selected";
  const created=spawnSync(process.execPath,["scripts/projects.mjs","create","--dir",other],
    {encoding:"utf8",input:JSON.stringify({id,type:"project",name:"Selected",month:"2026-12"})});
  assert.equal(created.status,0,created.stderr);
  writeFileSync(join(config,"locations.json"),JSON.stringify({[dir]:{[id]:other}}));
  const profile=join(config,"workspace.json");
  writeFileSync(profile,JSON.stringify({directory:dir,registered:false}));
  const list=()=>JSON.parse(hostSession(home)[2].content[0].text);
  assert.deepEqual(list(),[]);
  writeFileSync(profile,JSON.stringify({directory:dir,registered:true}));
  assert.equal(list()[0].id,id);
  writeFileSync(profile,JSON.stringify({directory:dir,registered:"false"}));
  assert.equal(hostSession(home)[2].isError,true);
});
