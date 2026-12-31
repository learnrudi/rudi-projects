// Private, synthetic reviewer baseline. Never include test names, logs, errors or local paths.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {run} from "node:test";
import {fileURLToPath,pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {workerBundle} from "./bundle.mjs";
import {portalBundle} from "./portal-bundle.mjs";
import {bundleMcp} from "./remote-mcp/bundle.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const scope={
  isolation:["remote-mcp-identity","relationships-api"],
  signIn:["web-owner","portal-workspace"],
  tabSaves:["permissions","remote-mcp-assignment"],
  guests:["guest-sharing"],
  files:["library-shares"],
  mcpGrants:["remote-mcp","remote-mcp-writer"],
  redaction:["activity","diagnostics"],
  operations:["workspace","remote-mcp-workforce","customer-operations"],
  recovery:["recovery","relationships-drill","recovery-custody","recovery-custody-receipts"]
};
const suites=Object.entries(scope).flatMap(([area,names])=>names.map(name=>({
  area,name,file:fileURLToPath(new URL("./checks/"+name+".mjs",import.meta.url))
})));

export function reviewFiles(){
  return suites.map(s=>s.file);
}

async function buildIdentity(){
  const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  const head=git("rev-parse","HEAD");
  const modified=Boolean(git("status","--porcelain","--untracked-files=normal"));
  const inputs=[new URL(import.meta.url),new URL("./package-lock.json",import.meta.url),...reviewFiles()];
  const checks=sha256(JSON.stringify(inputs.map(file=>sha256(readFileSync(file)))));
  const workers={workspace:sha256(await workerBundle()),portal:sha256(await portalBundle())};
  for(const name of ["owner","hosted","pilot"])workers[name]=sha256(await bundleMcp(name));
  return {head,modified,checks,workers};
}

const fields=["tests","passed","failed","cancelled","skipped","todo"];
function counts(data){
  const result={};
  for(const key of fields){
    const n=data.counts[key];
    if(!Number.isSafeInteger(n)||n<0)throw Error("Invalid test count");
    result[key]=n;
  }
  return result;
}

// A runner can report success for a file with no tests or a skipped suite.
// Require one summary per selected file and reconcile with the complete run.
export async function summarize(events){
  const entries=new Map();
  const files=new Set(reviewFiles());
  let overall;
  for await(const {type,data} of events){
    if(type!=="test:summary")continue;
    const file=data.entryFile??data.file;
    if(overall||file&&(!files.has(file)||entries.has(file)))throw Error("Unexpected test summary");
    const summary={success:data.success===true,...counts(data)};
    if(file)entries.set(file,summary);
    else overall=summary;
  }
  const totals=Object.fromEntries(fields.map(key=>[key,0]));
  const results=suites.map(({area,name,file})=>{
    const summary=entries.get(file);
    if(!summary)return {area,name,status:"missing"};
    for(const key of fields)totals[key]+=summary[key];
    const {success,...numbers}=summary;
    const status=!success||numbers.failed||numbers.cancelled?"failed":
      !numbers.tests||numbers.skipped||numbers.todo||numbers.tests!==numbers.passed?"incomplete":"passed";
    return {area,name,status,...numbers};
  });
  const complete=overall?.success===true&&fields.every(k=>totals[k]===overall[k])&&results.every(r=>r.status==="passed");
  return {complete,totals,results};
}

async function baseline(){
  if(process.argv.length!==2||process.execArgv.length||process.env.NODE_TEST_CONTEXT)throw Error("Use the standalone command");
  const build=await buildIdentity();
  const events=run({files:reviewFiles(),cwd:root,concurrency:2,isolation:"process"});
  const result=await summarize(events);
  if(!isDeepStrictEqual(build,await buildIdentity()))throw Error("Build changed");
  return {scope:"synthetic",node:process.version,platform:process.platform,build,...result};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const report=await baseline();
    console.log(JSON.stringify(report,null,2));
    if(!report.complete)process.exitCode=1;
  }catch{
    console.error("Review baseline unavailable. Check Node 24, Git, locked dependencies and stable source files.");
    process.exitCode=1;
  }
}
