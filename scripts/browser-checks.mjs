// Run every standalone Chrome check, or one shard of them for CI.
//   node scripts/browser-checks.mjs [--shard=1/3]
import {spawnSync} from "node:child_process";
import {readFileSync,readdirSync} from "node:fs";
import {fileURLToPath,pathToFileURL} from "node:url";

const root=new URL("../",import.meta.url);
const limit=5*60_000;
// These need a separate, matching Cloud checkout. See MANAGED-TASKS.md.
const cloud=new Set(["managed_permissions.py","task_permissions.py"]);

// Discover scripts so a new check cannot be left out of CI by accident.
export function checks(){
  const local=readdirSync(new URL("test/",root)).sort()
    .filter(name=>name.endsWith(".py")&&!cloud.has(name))
    .filter(name=>readFileSync(new URL("test/"+name,root),"utf8").includes("sync_playwright()"))
    .map(name=>["test/"+name]);
  return [...local,["cloudflare/checks/panel.py"],["cloudflare/checks/panel.py","--portal"],
    ["cloudflare/checks/panel.py","--campaign"],["cloudflare/checks/customer_campaign.py"]];
}

export function parseShard(value){
  const [,index,count]=(/^([1-9]\d?)\/([1-9]\d?)$/.exec(value)??[]).map(Number);
  if(!index||index>count)throw Error("Use --shard=1/3, from 1 up to the number of shards.");
  return {index,count};
}

export function selectShard(list,{index,count}){
  return list.filter((_,position)=>position%count===index-1);
}

function run(entry){
  const started=Date.now();
  const result=spawnSync("python3",["-u","-B",...entry],
    {cwd:fileURLToPath(root),encoding:"utf8",timeout:limit,killSignal:"SIGKILL",maxBuffer:32*1024*1024});
  const passed=result.status===0;
  console.log((passed?"PASS ":"FAIL ")+entry.join(" ")+" ("+Math.round((Date.now()-started)/1000)+"s)");
  if(!passed){
    if(result.error)console.log(result.error.code==="ETIMEDOUT"?"Stopped after "+limit/60_000+" minutes.":result.error.message);
    console.log((result.stdout??"")+(result.stderr??""));
  }
  return passed;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [option,...extra]=process.argv.slice(2);
  if(extra.length||option!==undefined&&!option.startsWith("--shard="))throw Error("Use only --shard=1/3.");
  const shard=option?parseShard(option.slice("--shard=".length)):{index:1,count:1};
  const selected=selectShard(checks(),shard);
  const failed=selected.filter(entry=>!run(entry));
  console.log(selected.length-failed.length+" of "+selected.length+" browser checks passed.");
  if(failed.length)process.exitCode=1;
}
