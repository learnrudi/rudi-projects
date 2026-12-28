// Only bundled by the protected base Workspace. Never called in My work or on a client portal.
const progressNames={request:"Started",progress:"Progress",scope:"Scope",review:"Review",
  blocker:"Blocked",result:"Result",saved:"Recorded",activity:"Tool activity"};
function latestTasks(events){
  const recent=new Map();
  for(const event of events){
    const key=event.slug+"/"+event.taskId;
    const row=recent.get(key);
    if(!row)recent.set(key,{...event});
    else if((row.summary==="Manager verified the saved task update."||row.summary==="Codex reported tool activity in the linked session.")&&
        !["saved","activity"].includes(event.kind))row.summary=event.summary;
  }
  return [...recent.values()].slice(0,3);
}
function progressRows(parent,plans,events){
  const date=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
  for(const event of events){
    const plan=plans.find(p=>p.slug===event.slug);
    if(!plan)continue;
    const task=plan.tasks.find(t=>t.id===event.taskId);
    const url=planHref(plan)+(task?"#task-"+encodeURIComponent(task.id):"#activity");
    const row=link(parent,"",url,"workLine");
    const text=node(row,"span",undefined,"lineText");
    node(text,"strong",event.summary);
    const timestamp=date.format(new Date(event.reportedAt*1000));
    node(text,"span",[timestamp,plan.name,task?.name??"Local task"].join(" · "));
    const label=event.status??progressNames[event.kind];
    node(row,"span",label,label==="Blocked"?"state block":"state");
  }
}

function monitorCodex(plans,refresh){
  if(!plans.some(p=>p.planId&&!p.original))return;
  const block=surface(root,"Codex activity");
  block.classList.add("codexFeed");
  root.querySelector(".overviewLayout").before(block);
  const stamp=node(block.firstChild,"span",undefined,"feedStamp");
  block.hidden=true;
  const rows=node(block,"div"),controller=new AbortController();
  const {signal}=controller;
  let timer,previous,events=[],needsSummary=false,history;
  const more=button(block,"Show recent activity",()=>{
    history=panelFor("Recent Codex activity");
    progressRows(history,plans,events);
  },"viewAll");
  function stop(){
    clearTimeout(timer);
    controller.abort();
  }
  async function check(){
    try{
      if(document.hidden||signal.aborted)return;
      const res=await fetch("/workspace/codex-progress",{cache:"no-store",redirect:"error",
        signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(signal.aborted)return;
      const next=JSON.stringify(data.events);
      if(next!==previous){
        needsSummary=data.events.some(e=>e.status);
        if(history?.open&&events.some(old=>!data.events.some(e=>e.id===old.id)))history.close();
        events=data.events;
        rows.replaceChildren();
        progressRows(rows,plans,latestTasks(events));
        previous=next;
        more.hidden=events.length<=rows.childElementCount;
      }
      if(needsSummary&&!document.querySelector("dialog[open],details[open]")){
        if(await refresh()||signal.aborted)return;
        needsSummary=!!document.querySelector("dialog[open],details[open]");
      }
      stamp.textContent="Checked "+new Date().toLocaleTimeString();
      block.hidden=!rows.childElementCount;
    }catch{
      if(signal.aborted)return;
      history?.close();
      rows.replaceChildren();
      more.hidden=true;
      previous=undefined;
      stamp.textContent="Updates unavailable · Retrying";
      block.hidden=false;
    }finally{
      if(!signal.aborted)timer=setTimeout(check,10000);
    }
  }
  check();
  return stop;
}
