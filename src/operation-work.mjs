// Private work rows share identity and state with the run. Never attach them
// to the editable plan or to an export, preview or guest schedule.
function canSeeRunWork(){
  return plan.type==="role"&&!previewSession&&!permissionPreview&&
    (!cloudflareProject||onlinePlan&&document.body.dataset.projectRole==="owner");
}

function workDetail(item,row){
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
    const state=add(line,"span","",row.status??"Text document");
    if(row.reason)state.title=row.reason;
    const updated=add(line,"time","",new Date(row.updatedAt).toLocaleDateString());
    updated.dateTime=row.updatedAt;
  }
}

function mountRunWork(parent,view){
  if(!canSeeRunWork())return;
  const root=add(parent,"section","requestWork");
  if(view==="tasks")parent.prepend(root);
  const top=add(root,"div","flowBar");
  const title={tasks:"Request tasks",documents:"Request documents",deliverables:"Request deliverables",overview:"Recent requests"};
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

function scheduleRunWork(chart,isList){
  chart.querySelector(".requestWork")?.remove();
  if(isList)mountRunWork(chart,"tasks");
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
