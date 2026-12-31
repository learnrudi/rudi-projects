// Primary RUDI release checkout only. No ambient consent and no web changes.
import {execFileSync} from "node:child_process";
import {existsSync,lstatSync,mkdirSync,readFileSync,renameSync,writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {checkpoint,connect,pilot} from "./account.mjs";
import {exclusive,journal} from "./journal.mjs";
import {primaryCheckout} from "./portal-home.mjs";
import {hash,mainHead} from "./stage-candidate.mjs";
import {receipt} from "./stage-state.mjs";
import {retainedWeb} from "./health-retained.mjs";
import {healthModules} from "./health-package.mjs";
import {worker,bucket,operate,requireHealth,recoveryProof,collectorDeployment} from "./health-controls.mjs";

function local(operator){
  const dir=join(homedir(),".rudi","workspace-health-web"),file=join(dir,"receipt.json");
  const key=hash(JSON.stringify([operator.account,operator.email,worker,bucket]));
  for(const p of [dir,file])if(existsSync(p)){
    const s=lstatSync(p);
    requireHealth((p===dir?s.isDirectory():s.isFile()&&s.nlink===1)&&s.uid===process.getuid()&&!(s.mode&0o077));
  }
  const read=()=>existsSync(file)?JSON.parse(readFileSync(file,"utf8")):{key};
  const state=read();
  requireHealth(state.key===key);
  return {state,save(patch){
    requireHealth(isDeepStrictEqual(state,read()));
    mkdirSync(dir,{recursive:true,mode:0o700});
    const temp=file+".new";
    writeFileSync(temp,JSON.stringify({...state,...patch}),{flag:"wx",mode:0o600});
    renameSync(temp,file);
    Object.assign(state,patch);
    requireHealth(isDeepStrictEqual(read(),state));
  }};
}

export function planCollector(api,operation,version){
  if(["capture","exercise","deliver","disarm"].includes(operation))
    return collectorDeployment(api,version);
}

const actions=["bootstrap","recover","capture","start","exercise","deliver","capture-retained","deliver-retained","stop","disarm"];
export async function command(action,apply,readApproval){
  requireHealth(action==="status"&&!apply||actions.includes(action));
  requireHealth(primaryCheckout().href===new URL("../",import.meta.url).href);
  const git=(...args)=>execFileSync("git",args,{cwd:primaryCheckout(),encoding:"utf8"}).trim();
  const run=async()=>{
    const operator=connect(),record=local(operator),{state}=record;
    if(action==="status")return operate({operator,record},action);
    const candidate=await healthModules(),sha=git("rev-parse","HEAD");
    const emergency=["stop","disarm"].includes(action);
    requireHealth(git("branch","--show-current")==="main"&&!git("status","--porcelain"));
    const {state:base}=await checkpoint(operator,false);
    const {state:stage}=receipt(operator,false);
    if(!emergency){
      requireHealth(mainHead()===sha&&stage.sha===sha&&stage.build===hash(candidate.base)&&
        stage.verified&&stage.run&&isDeepStrictEqual(base,journal(pilot.client).read().resources));
    }
    const recipient=stage.webOwner?.alternate;
    const retained=action.endsWith("-retained");
    const operation=retained?action.slice(0,-9):action;
    const signed=["exercise","deliver"].includes(operation);
    if(signed)requireHealth(recipient&&stage.webOwner.owner===operator.email&&
      stage.webOwner.domain==="staging.workspace.learnrudi.com"&&stage.app===stage.webOwner.app);
    const modules=retained?await retainedWeb(operator.api,base,state,candidate,recipient):candidate;
    const description={action,worker,bucket,sha,baseVersion:base.releaseVersion,version:state.version??null,
      mode:state.mode??null,scheduled:!!state.scheduled,release:modules.release,
      base:hash(modules.base),producer:hash(modules.producer),monitor:hash(modules.monitor),bootstrap:hash(modules.bootstrap)};
    const plannedCollector=await planCollector(operator.api,operation,state.version);
    if(plannedCollector)description.collectorDeployment=plannedCollector;
    if(retained){
      description.staged=stage.build;
      description.retained=modules.retained;
    }
    if(action==="recover"){
      requireHealth(!base.webMonitor&&base.live&&base.workspaceActive&&base.releaseVersion);
      // Tie a separately reviewed recovery to this precise provider history.
      const proof=await recoveryProof({operator,record,modules,base});
      description.recovery=proof.recovery;
    }
    const pin=hash(JSON.stringify([description,state,recipient??null]));
    if(!apply)return {...description,pin};
    const approval=readApproval();
    requireHealth(approval.action===action&&approval.pin===pin&&approval.approved===true);
    if(signed){
      requireHealth(approval.recipient===recipient);
      approval.recipientHash=hash(recipient);
    }
    await operate({operator,base,record,modules,recipient,registeredAlternate:stage.webOwner?.alternate,
      plannedCollector,approval},operation);
    return {action,version:state.version,mode:state.mode,scheduled:state.scheduled,
      exercise:action==="exercise"?state.exerciseId:undefined};
  };
  return apply?exclusive(".publish",()=>exclusive(pilot.client,run)):run();
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const [action,flag,...rest]=process.argv.slice(2);
    requireHealth(!rest.length&&(!flag||flag==="--apply"));
    const result=await command(action,flag==="--apply",()=>{
      const input=readFileSync(0,"utf8");
      requireHealth(input.length<4096);
      return JSON.parse(input);
    });
    console.log(JSON.stringify(result));
  }catch(error){
    console.error("Monitoring held. Check the reviewed revision, private receipt, bindings and evidence.",
      Number.isInteger(error.status)?"Provider status "+error.status:"");
    process.exitCode=1;
  }
}
