import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createInterface} from "node:readline/promises";
import {connect} from "./account.mjs";
import {producerDigest} from "./monitored-release.mjs";
import {workerBundle} from "./bundle.mjs";
import {primaryCheckout} from "./portal-home.mjs";
import {receipt,directory} from "./stage-state.mjs";
import {mainHead,hash} from "./stage-candidate.mjs";
import {inspectStaging} from "./stage-sync.mjs";
import {schema} from "./stage-data.mjs";

async function staged(operator,source){
  const root=primaryCheckout();
  const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"}).trim();
  const {state}=receipt(operator);
  if(root.href!==new URL("../",import.meta.url).href||git("branch","--show-current")!=="main"||
    git("status","--porcelain")||state.sha!==git("rev-parse","HEAD")||!state.verified||!state.run||
    state.schema!==hash(JSON.stringify(schema()))||state.build!==hash(source))throw Error("Require clean main and its verified staging build");
  await inspectStaging(operator,state,source);
  if(mainHead()!==state.sha)throw Error("Main advanced since staging");
  return state;
}

function file(state,dir){
  return join(dir,"production-"+state.sha+"-"+state.build+".json");
}

function checkProof(state,dir,now){
  const path=file(state,dir);
  if(!existsSync(path))throw Error("Production held. Obtain separate approval for the exact staged commit and Worker digest.");
  const proof=JSON.parse(readFileSync(path,"utf8"));
  if(proof.sha!==state.sha||proof.digest!==state.build||proof.version!==state.releaseVersion||
    !Number.isSafeInteger(proof.time)||proof.time>now||now-proof.time>1800000)
    throw Error("Production approval expired or staged version changed");
  return proof;
}

// Only the dedicated base operation can request an attachment or detachment.
// Recheck the proof against the prepared modules immediately before consuming it.
export function pendingMonitor(operator){
  const {state}=receipt(operator);
  if(!existsSync(file(state,directory)))return;
  return checkProof(state,directory,Date.now()).monitor;
}

export function consume(state,dir,now=Date.now(),monitor){
  const proof=checkProof(state,dir,now);
  if(proof.monitor!==monitor)throw Error("Production approval does not match the monitoring selection");
  const path=file(state,dir);
  renameSync(path,path+"."+crypto.randomUUID()+".used");
}

export async function requireProduction(operator,source,monitor){
  consume(await staged(operator,source),directory,Date.now(),monitor);
}

async function command(){
  const [, ,action,sha,digest,monitor]=process.argv;
  const source=await workerBundle();
  const state=await staged(connect(),source);
  if(process.argv.length>6||monitor!==undefined&&monitor!=="detach"&&monitor!==await producerDigest(source))
    throw Error("Expected the reviewed Workspace producer digest or detach");
  if(action==="--status"){
    console.log("Verified staged commit and digest",state.sha,state.build);
    console.log("Optional production monitor producer",await producerDigest(source));
    console.log(existsSync(file(state,directory))?"Approval record present. Recheck at publish.":"Production held for explicit approval.");
    return;
  }
  if(action!=="--approve"||sha!==state.sha||digest!==state.build||!process.stdin.isTTY||!process.stdout.isTTY)
    throw Error("Interactive approval requires the exact staged commit and digest");
  const reader=createInterface({input:process.stdin,output:process.stdout});
  try{
    const answer=await reader.question("Approve RUDI web production "+sha+" "+digest+" monitoring "+(monitor??"off")+"? Type APPROVE PRODUCTION to confirm: ");
    if(answer!=="APPROVE PRODUCTION")throw Error("Production held");
    const prior=file(state,directory);
    if(existsSync(prior))renameSync(prior,prior+"."+crypto.randomUUID()+".superseded");
    writeFileSync(file(state,directory),JSON.stringify({sha,digest,monitor,version:state.releaseVersion,time:Date.now()}),{mode:0o600,flag:"wx"});
    console.log("One release authorized for 30 minutes. Run the reviewed base release separately.");
  }finally{reader.close()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await command();
