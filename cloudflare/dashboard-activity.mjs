// Owner only. Review data never enters the portfolio snapshot or shared dashboard.
const intakeTitles={unfiled:"Unfiled activity",suggestion:"Suggested tasks",gap:"Possible missed updates"};
async function privateActivity(signal,input){
  const post=input?{...sameOriginPost,headers:{"Content-Type":"application/json"},body:JSON.stringify(input)}:{};
  const response=await fetch("/workspace/agent-activity",{...post,cache:"no-store",redirect:"error",
    signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
  if(!response.ok)throw Error(response.status===409?"Already reviewed or access changed. Close and refresh.":
    response.status===403?"Private activity access changed.":"Private activity unavailable. Try again.");
  return response.json();
}

function reviewOutcome(parent,group,plans,send){
  const {events,state,project}=group;
  const form=node(parent,"form",undefined,"activityChoice");
  if(project)node(form,"strong",plans.find(p=>p.slug===project)?.name);
  for(const event of events){
    node(form,"span",event.summary);
    node(form,"small",event.source+" · "+new Date(event.occurredAt*1000).toLocaleString());
    if(event.evidence?.length)node(form,"small",event.evidence.join(" · "));
  }
  const ids={eventId:events[0].eventId,eventIds:events.map(e=>e.eventId)};
  if(state==="unfiled"){
    const select=node(form,"select");
    select.setAttribute("aria-label","Choose initiative");
    select.add(new Option("Choose initiative",""));
    for(const p of plans)select.add(new Option(p.name,p.id));
    const file=button(form,"File activity",()=>send({...ids,action:"file",id:select.value}),"primary");
    file.disabled=true;
    select.onchange=()=>{file.disabled=!select.value};
  }else{
    node(form,"small","Accept to send this to manager review. Tasks stay unchanged.");
    button(form,"Accept",()=>send({...ids,action:"accept"}),"primary");
  }
  button(form,"Dismiss",()=>send({...ids,action:"dismiss"}));
}

function reviewActivity(data,state,signal,reload,trigger){
  const panel=panelFor(intakeTitles[state]??"Agent activity today");
  const content=node(panel,"div");
  const feedback=node(panel,"p");
  feedback.setAttribute("role","status");
  let busy=false;
  async function send(input){
    if(busy)return;
    busy=true;
    try{
      const result=await privateActivity(signal,input);
      if(!panel.open)return;
      if(result.disabled)throw Error("Private activity access changed.");
      const plan=data.plans.find(p=>p.id===input.id);
      content.replaceChildren();
      if(plan&&result.state==="filed"){
        node(content,"p","Filed in "+plan.name+".");
        link(content,"View activity log",destination(plan.slug)+"#activity","workLine").focus();
      }else{
        feedback.textContent=({revoke:"Device revoked.",accept:"Accepted for manager review.",dismiss:"Dismissed.",
          file:"Filed for review."})[input.action];
      }
    }catch(error){
      content.replaceChildren();
      feedback.textContent=error.message;
    }
  }
  if(!state){
    for(const s of data.stats)node(content,"p",s.source+" · "+countLabel(s.total,"outcome")+" across "+countLabel(s.initiatives,"initiative"));
    for(const p of data.plans)link(content,p.name+" · Activity log",destination(p.slug)+"#activity","workLine");
    node(content,"h3","Daily review");
    if(!data.coverage.length)node(content,"p","No review received yet.");
    for(const item of data.coverage)node(content,"p",new Date(item.received).toLocaleString()+" · "+item.summary);
    if(data.devices.length)node(content,"h3","Connected devices");
    for(const d of data.devices){
      const row=node(content,"div",undefined,"workLine");
      lineText(row,d.id,d.role);
      button(row,"Revoke",()=>{
        if(confirm("Stop delivery from "+d.id+"?"))return send({action:"revoke",device:d.id});
      });
    }
  }else{
    for(const group of data.groups.filter(g=>g.state===state))reviewOutcome(content,group,data.plans,send);
    if(data.more)node(content,"p","Showing the most recent 100 reports. Review these to see earlier items.");
  }
  panel.addEventListener("close",()=>{trigger.focus();if(!signal.aborted)reload()},{once:true});
  return panel;
}

function monitorOwnerActivity(plans,refresh){
  const stop=monitorCodex(plans,refresh);
  const box=root.querySelector(".overviewLayout .workBlock");
  if(!box)return stop;
  const title=box.querySelector("h2"),original=title.textContent;
  const empty=box.querySelector(":scope > p");
  const inbox=node(box,"div");
  title.parentNode.after(inbox);
  const footer=node(box,"div");
  const controller=new AbortController();
  const signal=controller.signal;
  let timer,panel,version=0;
  footer.setAttribute("aria-busy","true");
  function clear(){
    inbox.replaceChildren();
    footer.replaceChildren();
    title.textContent=original;
    if(empty)empty.hidden=false;
  }
  function draw(data){
    const focus=document.activeElement?.dataset.review;
    clear();
    title.textContent=data.firstName?"Needs "+data.firstName:"Needs your review";
    if(empty)empty.hidden=!!data.groups.length;
    function row(area,state,label,detail){
      const el=button(area,"",()=>{panel=reviewActivity(data,state,signal,check,el)},"workLine");
      el.dataset.review=state;
      lineText(el,label,detail);
      if(focus===state)el.focus({preventScroll:true});
    }
    for(const [key,label] of Object.entries(intakeTitles)){
      const n=data.groups.filter(g=>g.state===key).length;
      if(n)row(inbox,key,label,n+(data.more?"+":"")+" to review · Private");
    }
    const stats=data.stats.map(s=>s.source+" "+s.total).join(" · ")||"No filed work yet";
    const time=new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
    row(footer,"","Agent activity today",stats+" · Updated "+time);
    if(focus!==undefined&&!box.contains(document.activeElement))footer.querySelector("button").focus({preventScroll:true});
  }
  async function check(){
    clearTimeout(timer);
    const current=++version;
    try{
      if(document.hidden||signal.aborted)return;
      const data=await privateActivity(signal);
      if(signal.aborted||current!==version)return;
      if(data.disabled){clear();panel?.close();return}
      if(!panel?.open)draw(data);
    }catch(error){
      if(signal.aborted||current!==version)return;
      clear();
      panel?.close();
      if(error.message!=="Private activity access changed.")button(footer,"Private activity unavailable. Retry",check,"viewAll");
    }finally{
      if(!signal.aborted&&current===version){
        footer.removeAttribute("aria-busy");
        timer=setTimeout(check,15000);
      }
    }
  }
  check();
  document.addEventListener("visibilitychange",check,{signal});
  return ()=>{clearTimeout(timer);controller.abort();panel?.close();stop?.()};
}
