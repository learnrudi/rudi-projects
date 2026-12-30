// Consume only normalized application events on stdin. Each operator stream
// belongs to one deployment. Never accept or forward raw provider logs.
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";

const services=new Set(["workspace","portal","owner-mcp","read-mcp"]);
const routes=new Set(["save","plan","workflow","file","workspace-api","mcp","other"]);
const windowMs=5*60_000;

export function incidentMonitor(){
  const streams=new Map();
  return function observe(input){
    const {service,route,release,event,time,status,reference}=input??{};
    if(!services.has(service)||!routes.has(route)||typeof release!=="string"||!/^[a-f0-9]{20}$/.test(release)||
        !Number.isSafeInteger(time)||time<0||!Number.isInteger(status))return;
    const failure=event==="workspace.failure"&&status>=500&&status<=599;
    const healthy=event==="workspace.probe"&&status>=200&&status<300;
    if(!healthy&&(!failure||typeof reference!=="string"||!/^[a-f0-9]{32}$/.test(reference)))return;
    const key=service+"."+route;
    const state=streams.get(key)??{recent:[],open:false,last:-1};
    if(time<state.last)return;
    streams.set(key,state);
    state.last=time;
    if(failure){
      state.recent=state.recent.filter(x=>x.time>time-windowMs);
      if(state.recent.some(x=>x.reference===reference))return;
      state.recent.push({reference,time});
      if(state.recent.length>3)state.recent.shift();
      state.probe=null;
      if(state.open||state.recent.length<3)return;
      state.open=true;
      return {event:"alert",service,route,release,time,reference};
    }
    if(!state.open)return;
    if(!state.probe||state.probe.release!==release||time-state.probe.time>windowMs){
      state.probe={time,release};
      return;
    }
    if(time<=state.probe.time)return;
    streams.delete(key);
    return {event:"recovered",service,route,release,time};
  };
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const observe=incidentMonitor();
  for await(const line of createInterface({input:process.stdin})){
    try{
      const transition=observe(JSON.parse(line));
      if(transition)console.log(JSON.stringify(transition));
    }catch{process.exitCode=1;console.error("Skipped invalid diagnostic input.")}
  }
}
