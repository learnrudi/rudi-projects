import {activateWorkspace} from "./workspace-deploy.mjs";
import {serve} from "./server.mjs";
import {launch} from "./launch.mjs";
import {readFileSync} from "node:fs";
import {verify} from "./verify.mjs";
import {connect} from "./account.mjs";
import {refreshDesign} from "./rudi-design.mjs";
import {testRudi} from "./rudi-check.mjs";

try{
  if(!process.env.PROJECTS_ACCESS_TOKEN)throw Error("Missing Access credential");
  const mode=process.argv[2];
  if(mode==="--verify")await verify();
  else if(mode==="--deploy-activity")await activateWorkspace(connect(),true);
  else if(mode==="--deploy-workspace")await activateWorkspace(connect());
  else if(mode==="--check-design"||mode==="--deploy-design")await refreshDesign(connect(),mode==="--deploy-design");
  else if(mode==="--test-rudi")await testRudi(connect());
  else if(mode==="--serve")await serve(connect());
  else if(mode==="--launch"){
    const input=JSON.parse(readFileSync(0,"utf8"));
    const result=await launch(connect(),input);
    console.log(result.existing?"Verified existing project":"Project active",result.url);
  }else throw Error("Unknown operator action");
}catch(error){
  console.error("Operator paused.",error instanceof SyntaxError?"Invalid input JSON":error.message);
  process.exitCode=1;
}
