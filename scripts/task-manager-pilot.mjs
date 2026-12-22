import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {encodePlan} from "../src/plan.mjs";
import {taskReport} from "../src/task-manager.mjs";
import {projectsExample} from "./projects-example.mjs";
import {build} from "./package.mjs";

// The example's PR numbers belong to this repository. Never run a command,
// open a URL or choose a checkout based on text in an arbitrary project.
function localMerges(){
  return execFileSync("git",["log","--first-parent","--merges","--format=%H %s","HEAD"],{
    cwd:new URL("../",import.meta.url),encoding:"utf8",stdio:["ignore","pipe","ignore"],timeout:5000
  });
}
export function pilotReport(history=localMerges){
  const plan=projectsExample();
  const id="building-rudi-projects";
  const revision=createHash("sha256").update(encodePlan(plan,id)).digest("hex");
  const report={id,revision,...taskReport(plan),source:"Bundled Building RUDI Projects example"};
  let log;
  try{log=history()}catch{
    return {...report,evidence:{source:"Local Git history",available:false}};
  }
  const merges=new Map();
  for(const line of log.split("\n")){
    const match=/^([0-9a-f]{40,64}) Merge pull request #(\d+) from learnrudi\//.exec(line);
    if(match)merges.set("pr-"+match[2],match[1]);
  }
  const matched=[],unconfirmed=[];
  for(const task of report.tasks.filter(t=>t.status==="Done")){
    if(merges.has(task.id))matched.push({id:task.id,commit:merges.get(task.id)});
    else unconfirmed.push(task.id);
  }
  return {...report,evidence:{source:"Local Git merge subjects on HEAD",available:true,matched,unconfirmed}};
}
function pilotPage(report){
  const snapshot=encodePlan(projectsExample(),report.revision);
  const {evidence,checkedAt}=report;
  const summary=evidence.available
    ?evidence.matched.length+" of "+report.counts.Done+" completed items matched local Git merges."
    :"Local Git history was unavailable.";
  const baseline="Example checked "+checkedAt.slice(0,10)+" · "+summary;
  return build({mode:"editor",snapshot}).replace("<body>",()=>'<body data-manager-baseline="'+baseline+'">');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=pilotReport();
  console.log(process.argv.includes("--html")?pilotPage(report):JSON.stringify(report,null,2));
}
