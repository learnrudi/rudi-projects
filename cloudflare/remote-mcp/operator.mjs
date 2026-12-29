import {readFileSync} from "node:fs";
import {checkPair} from "./identity-policy.mjs";
import {publish} from "./publish.mjs";
import {connect} from "../account.mjs";
import {inventory,ownerReceipt} from "./staging.mjs";

try{
  if(!process.env.PROJECTS_ACCESS_TOKEN||process.env.RUDI_RELEASE_SERVICE)throw Error("Use the interactive Projects provisioner.");
  const operator=connect();
  const policy=await ownerReceipt(operator);
  if(/-(maintenance|callback|directory|writer|session|setup|outreach)-owner$/.test(process.argv[2])){
    const {maintain}=await import("./owner-maintenance.mjs");
    await maintain(operator,policy,process.argv[2]);
  }else if(process.argv[2].endsWith("-owner")){
    const {ownerDeployment}=await import("./owner-deploy.mjs");
    const mode=process.argv[2];
    const info=mode.endsWith("-mcp-owner")?undefined:JSON.parse(readFileSync(0,"utf8"));
    const reader=mode.endsWith("-reader-owner")?info:undefined;
    const pair=info?checkPair(reader?info.pair:info,operator.email):undefined;
    await ownerDeployment(operator,policy,mode.replace(/-(identity|reader)-/,"-mcp-"),pair,reader);
  }else{
    const state=await inventory(operator,policy);
    console.log("RUDI owner, zone and sign-in policy verified.",{app:!!state.app,worker:!!state.worker,domain:!!state.domain});
    if(["--deploy-mcp-staging","--verify-mcp-staging"].includes(process.argv[2]))
      await publish(operator,policy,state,process.argv[2]==="--deploy-mcp-staging");
  }
}catch(error){
  console.error("MCP setup paused.",error instanceof SyntaxError?"Invalid configuration.":error.message);
  process.exitCode=1;
}
