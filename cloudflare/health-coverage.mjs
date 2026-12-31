import {windowMs} from "./monitor-events.mjs";
import {digest,transition} from "./health-delivery.mjs";

const minute=60000;
const route="monitoring";
const codes=new Set(["empty-result","invalid-result","source-drift","clock-ahead","stale-result",
  "clock-wait","write-retry","write-confirmed","event-conflict","write-error","rpc-error","rpc-retry","rpc-timeout","missed-tick"]);

// Bound both age and size. The operator only sees scheduled minutes, fixed
// categories and counts, never raw exceptions, responses or object keys.
export function diagnostics(items,cutoff){
  if(!Array.isArray(items))return [];
  return items.slice(-60).filter(item=>item&&Number.isSafeInteger(item.tick)&&item.tick>cutoff&&
    codes.has(item.reason)&&["healthy","failed","gap","drift"].includes(item.health))
    .map(({tick,reason,health})=>({tick,reason,health}));
}

export async function coverage(state,p,prior,check,cutoff){
  const {tick,health,reason,missed,healthyCount}=check;
  const recent=diagnostics(prior?.diagnostics,cutoff);
  if(missed)recent.push({tick,reason:"missed-tick",health});
  if(reason)recent.push({tick,reason,health});
  state.diagnostics=recent.slice(-60);
  const same=prior?.version===p.version&&prior.release===p.release&&prior.mode===p.mode&&
    prior.tick>=p.sendFrom&&prior.coverageFrom===p.sendFrom;
  state.coverageFrom=p.mode==="deliver"?p.sendFrom:null;
  state.missing=[];
  if(!same)delete state.active[route];
  if(p.mode!=="deliver"||health==="drift"||tick<p.sendFrom)return;
  // Count missing observations in a rolling window, even with a good
  // minute between them. A resumed scheduler can also reveal missed ticks.
  const missing=same?(prior.missing??[]).filter(t=>t>tick-windowMs):[];
  if(same)for(let i=Math.min(missed,2);i>0;i--)missing.push(tick-i*minute);
  if(health==="gap")missing.push(tick);
  state.missing=missing.slice(-2);
  const open=state.active[route];
  const change={service:"workspace",route,release:p.release,time:tick};
  if(open){
    if(healthyCount!==2)return;
    state.missing=[];
    if(!open.time||open.time<=cutoff){delete state.active[route];return}
    change.event="recovered";
  }else{
    if(missing.length<2)return;
    change.event="alert";
    change.reference=(await digest([p.deployment,p.version,route,tick].join(":"))).slice(0,32);
  }
  const item=await transition(p.deployment,change,state.active);
  state.history.push(item);
  if(!state.held.some(h=>h.id===item.incidentId))state.pending.push(item);
}
