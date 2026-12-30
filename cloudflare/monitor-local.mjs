import {once} from "node:events";
import {openMonitor} from "./monitor-store.mjs";

const maxLineBytes=1024;
const commands=new Set(["diagnostics","verified-probes","capture","rehearse","maintain"]);
const usage="Usage: node cloudflare/monitor-local.mjs PRIVATE_DIR DEPLOYMENT_ID diagnostics|verified-probes|capture|rehearse|maintain";

async function* lines(input){
  const buffer=Buffer.alloc(maxLineBytes);
  let length=0,oversize=false;
  for await(const chunk of input){
    let start=0;
    while(start<chunk.length){
      const end=chunk.indexOf(10,start);
      const stop=end<0?chunk.length:end;
      oversize=oversize||length+stop-start>maxLineBytes;
      if(!oversize){
        chunk.copy(buffer,length,start,stop);
        length+=stop-start;
      }
      if(end<0)break;
      yield oversize?null:buffer.toString("utf8",0,length);
      length=0;
      oversize=false;
      start=end+1;
    }
  }
  if(length||oversize)yield oversize?null:buffer.toString("utf8",0,length);
}

function parse(line){
  if(line===null)return;
  try{return JSON.parse(line)}catch{ /* Invalid input never enters the store. */ }
}

async function output(value){
  if(!process.stdout.write(JSON.stringify(value)+"\n"))await once(process.stdout,"drain");
}

async function ingest(record){
  const counts={accepted:0,duplicate:0,late:0,future:0,invalid:0};
  for await(const line of lines(process.stdin))counts[record(parse(line))]++;
  await output(counts);
  if(counts.future||counts.late||counts.invalid)process.exitCode=1;
}

async function run([directory,deployment,command,...extra]){
  if(!directory||!deployment||!commands.has(command)||extra.length){
    console.error(usage);
    process.exitCode=1;
    return;
  }
  const store=openMonitor(directory,deployment);
  try{
    if(command==="rehearse"){
      const counts=await store.rehearse();
      await output(counts);
      if(counts.held)process.exitCode=1;
      return;
    }
    if(command==="capture"){
      for(const item of store.readCapture())await output(item);
      return;
    }
    if(command==="diagnostics")await ingest(store.recordDiagnostic);
    if(command==="verified-probes")await ingest(store.recordVerifiedProbe);
    store.advance();
    if(command==="maintain")await store.maintainRehearsal();
  }finally{
    store.close();
  }
}

try{
  await run(process.argv.slice(2));
}catch{
  console.error("Monitoring command failed. Check the private store, scope, and operator inputs.");
  process.exitCode=1;
}
