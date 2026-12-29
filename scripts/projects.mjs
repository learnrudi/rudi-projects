#!/usr/bin/env node
import {readFileSync,writeFileSync} from "node:fs";
import {encodePlan} from "../src/plan.mjs";
import {build} from "./package.mjs";
import {execFile} from "node:child_process";
import {groupedWorkspace,hostWorkspace,initiativeWorkspace,workspace} from "../src/workspace.mjs";
import {stdio,execute,tools,actionFor,vocabulary} from "../src/mcp.mjs";
import {serve} from "../src/serve.mjs";
import {directoryHelp,runDirectory} from "../src/owner-directory.mjs";
import {monitor} from "./monitor.mjs";

const args=process.argv.slice(2);
const limited=args.includes("--report-only");
const pos=args.indexOf("--dir");
const directory=pos<0?process.env.RUDI_PROJECTS_DIR:args.splice(pos,2)[1];
function flag(name){
  const position=args.indexOf(name);
  if(position<0)return false;
  args.splice(position,1);
  return true;
}
const direct=flag("--direct"),registered=flag("--registered");
const tree=flag("--initiative-tree"),grouped=flag("--workspace-tree");
const offset=args[0]==="--help"?1:0;
const pair=args[offset]+"_"+args[offset+1];
if([...vocabulary.values()].includes(pair))args.splice(offset,2,pair);
const command=actionFor(args[0]),input=args[1];
function option(flag){return args.includes(flag)?args[args.indexOf(flag)+1]:undefined;}
try{
  if(tree&&grouped)throw Error("Choose one workspace layout.");
  if((tree||grouped)&&(!direct||registered||pos<0||!directory))
    throw Error("A tree layout requires --direct --dir <owner folder>.");
  const polling=args.includes("--every")||args.includes("--checks");
  if(polling&&command!=="report")throw Error("Polling is only available for report.");
  const project=option("--report-only");
  if(command==="mcp"&&!limited&&args.length!==1)throw Error("Unexpected MCP options. Check --help.");
  if(limited&&(command!=="mcp"||args.length!==3||input!=="--report-only"||
      !direct||registered||!project||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(project))){
    throw Error("Use mcp --report-only <id> --direct --dir <plan folder>.");
  }
  if(command==="directory"){
    if(tree||grouped||pos>=0||registered||direct||limited)throw Error("Directory requires a separate owner session.");
    console.log(JSON.stringify(await runDirectory(args.slice(1))));
  }else if(command==="--help"&&input==="directory"){
    console.log(directoryHelp);
  }else if(command==="--help"&&input){
    const tool=tools.find(t=>t.name===input||t.name==="projects_"+input);
    if(!tool)throw Error("Unknown tool. Use --help to list commands.");
    console.log(JSON.stringify(tool,null,2));
  }else if(!command||command==="--help"){
    console.log("rudi-workspace <command> [JSON or stdin] --dir <plan folder>\n"+
      "rudi-workspace serve <id> --dir <plan folder>\nrudi-workspace mcp --dir <plan folder>\n"+
      directoryHelp+"\n"+
      "rudi-workspace portfolio <id> <id> [...] --dir <plan folder>\n"+
      "--direct: Use only the selected --dir (default).\n"+
      "--workspace-tree: Create and open projects/, campaigns/ and operations/ with --direct --dir <workspace root>.\n"+
      "--initiative-tree: Open existing <id>/initiative.rudi.json and flat plans with --direct --dir.\n"+
      "--registered: Include approved plan registrations for this workspace.\n"+
      "report: Check once or use --every <minutes> --checks <count> in the foreground.\n"+
      "mcp --report-only <id> --direct --dir <plan folder>: Offer a single read-only project tool.\n"+
      "export: Write an approved viewer to a new HTML file using id, profile and output.\n"+
      "confirm-folder: State whether a copied, restored or remounted plan folder is the original or a copy, as {\"as\":\"original\"} or {\"as\":\"copy\"}.\n"+
      "rudi-workspace --help <command> prints the shared JSON schema without opening a plan.\n"+
      tools.map(t=>(t.name.startsWith("projects_")?actionFor(t.name):t.name.replace("_"," "))+" ("+t.name+"): "+t.description).join("\n"));
  }else if(command==="mcp"&&!directory&&pos<0&&!direct&&!registered){
    await stdio(hostWorkspace());
  }else{
    if(!directory)throw Error("Select a plan folder using --dir or RUDI_PROJECTS_DIR.");
    if(direct&&pos<0)throw Error("--direct requires an explicit --dir.");
    if(direct&&registered)throw Error("Choose either --direct or --registered.");
    const run=grouped?groupedWorkspace(directory):tree?initiativeWorkspace(directory):workspace(directory,registered?undefined:{});
    if(command==="mcp")await stdio(run,limited?project:undefined);
    else if(command==="portfolio"){
      const {localPortfolio}=await import("./portfolio.mjs");
      serve(run,input,console.log,{portfolio:localPortfolio(run,args.slice(1))});
    }else if(command==="serve")serve(run,input,url=>{
      console.log(url);
      if(args.includes("--open")&&process.platform==="darwin")execFile("open",[url],error=>{if(error)console.error("Open the local link above.")});
    },{materials:option("--materials"),workbook:option("--workbook")});
    else{
      let raw=polling&&input?.startsWith("--")?undefined:input;
      if(raw===undefined&&command!=="list"){
        raw="";
        process.stdin.setEncoding("utf8");
        for await(const chunk of process.stdin)raw+=chunk;
      }
      const args=JSON.parse(raw||"{}");
      if(polling){
        await monitor(()=>execute(run,"report",args),Number(option("--every")),Number(option("--checks")),
          value=>console.log(JSON.stringify(value)));
      } else if (command==="export") {
        const {id,profile,output}=args;
        if (typeof output!=="string" || !output.endsWith(".html") || typeof profile!=="string")
          throw Error("Supply id, profile path and a new .html output path.");
        const {plan,revision}=run("read",{id});
        const html=build({snapshot:encodePlan(plan,id),profile:JSON.parse(readFileSync(profile,"utf8"))});
        writeFileSync(output,html,{flag:"wx",mode:0o600});
        console.log(JSON.stringify({id,revision,exported:true}));
      } else if (command==="confirm-folder") {
        // A person decides this. It is not offered to agents through MCP.
        console.log(JSON.stringify(run("confirm-folder",{as:args.as})));
      } else console.log(JSON.stringify(execute(run,command,args)));
    }
  }
}catch(e){
  console.error(JSON.stringify({error:e.message}));
  process.exitCode=1;
}
