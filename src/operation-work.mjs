// Private work rows share identity and state with the run. Never attach them
// to the editable plan or to an export, preview or guest schedule.
function operationOnly(){
  return onlinePlan&&document.body.dataset.operationOwner==="true"&&
    previewSession?.hosted&&previewSession.access.role==="viewer"&&!permissionPreview;
}
function canSeeRunWork(){
  if(plan.type!=="role"||permissionPreview)return false;
  if(operationOnly())return true;
  return !previewSession&&(!cloudflareProject||onlinePlan&&document.body.dataset.projectRole==="owner");
}

function openRequestFile(item,row){
  const file={title:row.name??row.title,filename:row.filename,loadRequest:async()=>{
    const reply=await flowCall("runs_read",{runId:item.id,fileStep:row.stepKey});
    if(!canSeeRunWork()||reply.file.filename!==row.filename)throw Error("Request changed.");
    return Uint8Array.from(atob(reply.file.base64),ch=>ch.charCodeAt(0));
  }};
  previewFile([file],file);
}
function workDetail(item,row){
  if(row.filename&&row.size)return openRequestFile(item,row);
  const root=flowWindow(row.name??row.title,item.input);
  flowWait(root,async()=>{
    const {run}=await flowCall("runs_read",{runId:item.id});
    if(!root.isConnected||!canSeeRunWork())return;
    const step=run.steps.find(s=>s.key===row.stepKey);
    if(!step)throw Error("Step unavailable. Refresh this request.");
    const bar=add(root,"div","flowBar");
    add(bar,"strong","",step.assignee);
    flowNav(bar,"View run",()=>flowDetail(item.id));
    add(root,"p","",step.instruction);
    if(step.needs.length){
      const deps=run.steps.filter(s=>step.needs.includes(s.key)).map(s=>s.name);
      add(root,"p","","Requires "+deps.join(" · "));
    }
    if(!step.result){
      add(root,"p","flowInput",step.reason||step.gap||"Expected · "+step.output);
      return;
    }
    add(root,"h3","","Saved result");
    add(root,"p","flowInput",step.result);
    if(step.file){
      flowNav(root,"Open "+step.file.filename,()=>openRequestFile(item,{...row,filename:step.file.filename}));
      return;
    }
    flowNav(root,"Download text",()=>{
      const link=document.createElement("a");
      link.download=run.id+"-"+step.key+".txt";
      link.href=URL.createObjectURL(new Blob([item.input,"\n",step.name," · ",step.assignee,"\n\n",step.result],{type:"text/plain;charset=utf-8"}));
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    });
  });
}

function workGroup(root,item,view){
  if(view==="timeline")return requestTimeline(root,item);
  const group=add(root,"section","requestGroup");
  const heading=add(group,"div","flowBar");
  const title=add(heading,"h4","",item.input);
  title.title=item.input;
  add(heading,"small","",item.name+" · v"+item.workflowVersion+" · "+new Date(item.startedAt).toLocaleString());
  const status=item.done+" of "+item.total+" done · "+item.status;
  flowNav(heading,status,()=>flowDetail(item.id));
  if(view==="overview")return;
  const rows=item[view];
  if(!rows.length)add(group,"p","helper","Submitted results will appear here.");
  if(rows.length){
    const labels=add(group,"div","requestRow requestLabels");
    for(const name of [view==="tasks"?"Task":view==="documents"?"Document":"Deliverable","Assigned to",view==="documents"?"Format":"Status","Updated"])
      add(labels,"span","",name);
  }
  for(const row of rows){
    const line=add(group,"div","requestRow");
    const label=flowNav(line,row.title??row.name,()=>workDetail(item,row));
    label.title=row.expected??row.reason??row.filename??"";
    if(row.available||row.filename)label.setAttribute("aria-description","Open saved result");
    add(line,"span","",row.assignee);
    const type=row.format&& !["text","text/plain"].includes(row.format)?row.format.toUpperCase():"";
    const status=row.status?[row.status,view==="deliverables"&&type].filter(Boolean).join(" · "):type||"Text document";
    const state=add(line,"span","",status);
    if(row.reason)state.title=row.reason;
    const updated=add(line,"time","",new Date(row.updatedAt).toLocaleDateString());
    updated.dateTime=row.updatedAt;
  }
}

function mountRunWork(parent,view){
  if(!canSeeRunWork())return;
  const root=add(parent,"section","requestWork");
  if(view==="tasks"||view==="timeline")parent.prepend(root);
  const top=add(root,"div","flowBar");
  const title={timeline:"Request timeline",tasks:"Request tasks",documents:"Request documents",deliverables:"Request deliverables",overview:"Recent requests"};
  add(top,"h3","",title[view]);
  add(top,"small","","Private · All weeks");
  const search=add(top,"input");
  search.type="search";
  search.placeholder="Find a request";
  search.setAttribute("aria-label","Find a request");
  const message=add(root,"p","helper");
  message.setAttribute("role","status");
  const body=add(root,"div"),pager=add(root,"div","flowBar");
  let sequence=0,timer;
  async function show(offset=0){
    const ticket=++sequence;
    const query=search.value.trim();
    message.textContent="Checking requests…";
    try{
      const data=await flowCall("operations_work",{offset,...(query?{query}:{})});
      if(!root.isConnected||!canSeeRunWork()||ticket!==sequence)return;
      root.hidden=!query&&!offset&&!data.total;
      root.classList.toggle("hasRequests",!!data.total||!!query||!!offset);
      message.textContent=data.items.length?"":"No matching requests.";
      body.replaceChildren();
      pager.replaceChildren();
      for(const item of data.items)workGroup(body,item,view);
      const next=offset+data.items.length;
      if(offset)flowNav(pager,"Previous requests",()=>show(Math.max(0,offset-5)));
      if(next<data.total)flowNav(pager,"More requests",()=>show(next));
    }catch(error){
      if(ticket!==sequence)return;
      body.replaceChildren();
      pager.replaceChildren();
      message.textContent=error.message;
    }
  }
  flowNav(top,"Refresh requests",()=>show());
  search.oninput=()=>{
    sequence++;
    clearTimeout(timer);
    timer=setTimeout(()=>{if(root.isConnected)show()},200);
  };
  if(cloudflareProject)root.refreshRequests=()=>show();
  show();
}

function requestTimeline(parent,item){
  const group=add(parent,"details","requestGroup requestTimeline");
  group.open=parent.children.length===1;
  const head=add(group,"summary");
  add(head,"strong","",item.input);
  add(head,"small","",item.name+" · v"+item.workflowVersion+" · "+item.done+" of "+item.total+" done · "+item.status);
  const start=item.startedAt.slice(0,10),end=item.tasks.map(t=>t.end).sort().at(-1);
  const offset=date=>Math.round((Date.parse(date)-Date.parse(start))/86400000);
  const total=offset(end)+1;
  const header=add(group,"div","requestDates");
  flowNav(header,"View run",()=>flowDetail(item.id));
  add(header,"small","","Planned · "+start+(start===end?"":" – "+end));
  for(const row of item.tasks){
    const line=add(group,"div","requestSpan");
    const label=add(line,"div");
    flowNav(label,row.name,()=>workDetail(item,row));
    add(label,"small","",row.assignee+" · "+row.status);
    if(row.needs.length)add(label,"small","","After "+row.needs.map(id=>item.tasks.find(t=>t.id===id).name).join(", "));
    const range=add(line,"div");
    const track=add(range,"div","requestTrack");
    track.style.backgroundSize=100/total+"% 100%";
    const bar=add(track,"div",row.status==="Done"?"complete":"");
    bar.style.left=100*offset(row.start)/total+"%";
    bar.style.width=100*(offset(row.end)-offset(row.start)+1)/total+"%";
    add(range,"small","",row.start===row.end?shortDate(row.start):rangeLabel(row));
  }
}
function scheduleRunWork(chart,isList){
  chart.querySelector(".requestWork")?.remove();
  mountRunWork(chart,isList?"tasks":"timeline");
}

// Refresh after actions in the run drawer and when returning from a host.
function refreshRunWork(){
  if(document.hidden||!canSeeRunWork())return;
  for(const node of document.querySelectorAll(".requestWork")){
    if(!node.parentElement.closest("[hidden]"))node.refreshRequests?.();
  }
}
window.addEventListener("focus",refreshRunWork);
document.addEventListener("visibilitychange",refreshRunWork);
