// The CLI and staging exercise share one transition rule per deployment.
import {monitorRoute,opaqueHex,windowMs} from "./monitor-events.mjs";

export function incidentMonitor(){
  const streams=new Map();
  return function observe(input){
    const {service,route,release,event,time,status,reference}=input??{};
    if(!monitorRoute(service,route)||!opaqueHex(release,20)||
        !Number.isSafeInteger(time)||time<0||!Number.isInteger(status))return;
    const failure=event==="workspace.failure"&&status>=500&&status<=599;
    const healthy=event==="workspace.probe"&&status>=200&&status<300;
    if(!healthy&&(!failure||!opaqueHex(reference,32)))return;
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
