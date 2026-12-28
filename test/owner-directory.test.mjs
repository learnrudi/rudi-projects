import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {directoryCommand} from "../src/owner-directory.mjs";

test("explicit owner directory CLI never accepts local scopes or report-only access",()=>{
  for(const option of [["--report-only","demo"],["--dir","."],["--registered"],["--direct"],["--workspace-tree"]]){
    const result=spawnSync(process.execPath,["scripts/projects.mjs","directory","list","--owner",...option],{encoding:"utf8"});
    assert.notEqual(result.status,0);
    assert.equal(result.stdout,"");
  }
});
test("owner commands reject cross-organization results and unconfirmed saves",async()=>{
  const scope={organization:"rudi",synthetic:false,readOnly:false,writes:["teams_member_save"]};
  const request={id:crypto.randomUUID(),profileId:crypto.randomUUID(),requestId:crypto.randomUUID(),revision:"1",
    member:{name:"AI",type:"agent",role:"Review",supervisor:"Jordan"}};
  const call=async(name,args)=>{
    assert.equal(args.organization,"rudi");
    return name==="workspace_switch"?scope:{organization:"rudi",id:request.id,revision:"2"};
  };
  await assert.rejects(directoryCommand("list",{organization:"other"},call));
  await assert.rejects(directoryCommand("assign",{...request,previous:"other"},call));
  await assert.rejects(directoryCommand("assign",request,call),/Unconfirmed/);
  await assert.rejects(directoryCommand("list",{},async()=>({...scope,organization:"other"})),/Verify/);
  assert.equal((await directoryCommand("target",{id:request.id},call)).revision,"2");
});
