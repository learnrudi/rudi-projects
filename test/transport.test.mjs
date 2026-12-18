import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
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
 for(const action of ["prospects","prospect","sequences","sequence","pipeline","move","analytics","deliverables","deliverable"])
   assert.ok(replies[1].result.tools.some(t=>t.name==="projects_"+action),action);
 assert.equal(replies[2].result.isError,undefined);
 assert.equal(execute("read",'{"id":"test"}')[0].plan.team[0].name,"Ari");
});