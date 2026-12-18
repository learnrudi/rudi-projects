#!/usr/bin/env node
import {readFileSync,writeFileSync} from "node:fs";
import {encodePlan} from "../src/plan.mjs";
import {build} from "./package.mjs";
import {execFile} from "node:child_process";
import {workspace} from "../src/workspace.mjs";
import {stdio,execute,tools} from "../src/mcp.mjs";
import {serve} from "../src/serve.mjs";

const args=process.argv.slice(2);
const pos=args.indexOf("--dir");
const directory=pos<0?process.env.RUDI_PROJECTS_DIR:args.splice(pos,2)[1];
const [command,input]=args;
function option(flag){return args.includes(flag)?args[args.indexOf(flag)+1]:undefined;}
try{
  if(!command||command==="--help"){
    console.log("rudi-projects <command> [JSON or stdin] --dir <plan folder>\n"+
      "rudi-projects serve <id> --dir <plan folder>\nrudi-projects mcp --dir <plan folder>\n"+
      "export: Write an approved viewer to a new HTML file using id, profile and output.\n"+
      tools.map(t=>t.name+": "+t.description).join("\n"));
  }else{
    if(!directory)throw Error("Select a plan folder using --dir or RUDI_PROJECTS_DIR.");
    const run=workspace(directory);
    if(command==="mcp")await stdio(run);
    else if(command==="serve")serve(run,input,url=>{
      console.log(url);
      if(args.includes("--open")&&process.platform==="darwin")execFile("open",[url],error=>{if(error)console.error("Open the local link above.")});
    },{materials:option("--materials"),workbook:option("--workbook")});
    else{
      let raw=input;
      if(raw===undefined&&command!=="list"){
        raw="";
        process.stdin.setEncoding("utf8");
        for await(const chunk of process.stdin)raw+=chunk;
      }
      const args=JSON.parse(raw||"{}");
      if (command==="export") {
        const {id,profile,output}=args;
        if (typeof output!=="string" || !output.endsWith(".html") || typeof profile!=="string")
          throw Error("Supply id, profile path and a new .html output path.");
        const {plan,revision}=run("read",{id});
        const html=build({snapshot:encodePlan(plan,id),profile:JSON.parse(readFileSync(profile,"utf8"))});
        writeFileSync(output,html,{flag:"wx",mode:0o600});
        console.log(JSON.stringify({id,revision,exported:true}));
      } else console.log(JSON.stringify(execute(run,command,args)));
    }
  }
}catch(e){
  console.error(JSON.stringify({error:e.message}));
  process.exitCode=1;
}
