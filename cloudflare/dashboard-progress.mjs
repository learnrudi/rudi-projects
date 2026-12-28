// Only the base owner dashboard checks for changes. Nothing from the progress
// stream is rendered. Reload visible task data through the usual membership check.
function monitorCodex(plans,refresh){
  if(!plans.some(p=>p.planId&&!p.original))return;
  const controller=new AbortController();
  const {signal}=controller;
  let timer,previous,needsSummary=false;
  function stop(){
    clearTimeout(timer);
    controller.abort();
  }
  const busy=()=>document.querySelector("dialog[open],details[open]");
  async function check(){
    try{
      if(document.hidden||signal.aborted)return;
      const res=await fetch("/workspace/codex-progress",{cache:"no-store",redirect:"error",
        signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
      if(!res.ok)throw Error();
      const {events}=await res.json();
      if(signal.aborted)return;
      const next=JSON.stringify(events.filter(e=>e.status).map(e=>e.id));
      if(next!==previous){
        needsSummary=needsSummary||events.some(e=>e.status);
        previous=next;
      }
      if(needsSummary&&!busy()){
        if(await refresh()||signal.aborted)return;
        needsSummary=!!busy();
      }
    }catch{
      // Leave the current dashboard intact and retry on the next check.
      previous=undefined;
    }finally{
      if(!signal.aborted)timer=setTimeout(check,10000);
    }
  }
  check();
  return stop;
}
