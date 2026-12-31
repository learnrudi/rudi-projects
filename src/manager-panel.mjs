// This panel has no reference to a project writer. Reading another tab's
// snapshot must not advance the editor's revision or replace its draft.
// Downloaded edits must not inherit the original evidence or auto-open state.
template.querySelector("body").removeAttribute("data-manager-baseline");
template.querySelector("body").removeAttribute("data-manager-id");
async function currentReport(path,signal){
  if(path){
    const response=await fetch(path,{
      method:"GET",cache:"no-store",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])
    });
    if(!response.ok)throw Error("Unavailable project");
    return response.json();
  }
  if(shared||unsaved||!storeForPage)return taskReport(plan,new Date(),readPrerequisite);
  const latest=storeForPage.peek();
  return {...taskReport(latest??plan),fromStorage:!!latest};
}

// Name a prerequisite only after a fresh read of its project.
function waitingNames(task,index){
  const other=(task.prerequisites??[]).filter(item=>!item.met).map(item=>
    item.name?item.name+" in "+item.projectName+" ("+item.state.toLowerCase()+", due "+item.due+")":"an unavailable requirement in another project");
  return [...task.waitingFor.map(key=>index.get(key).name),...other].join(", ");
}
function managerSections(root,report){
  const {tasks,attention,deliverables,team}=report;
  const index=new Map(tasks.map(t=>[t.id,t]));
  const group=(title,items,format)=>{
    if(!items.length)return;
    add(root,"h3","",title);
    for(const item of items){
      const [name,note]=format(item);
      const row=add(root,"div","managerRow");
      add(row,"strong","",name);
      add(row,"span","",note);
    }
  };
  const who=(t,date=t.end)=>[t.priority&&t.priority+" priority",t.assignee||"Unassigned",date].filter(Boolean).join(" · ");
  group("Blocked",attention.blockers.map(id=>index.get(id)),t=>[t.name,who(t)]);
  group("In progress",tasks.filter(t=>t.status==="In progress"),t=>[t.name,who(t)]);
  group("Deliverables to review",deliverables.filter(d=>attention.reviews.includes(d.id)),
    d=>[d.name,[d.status,d.owner,d.due].filter(Boolean).join(" · ")]);
  group("Dependencies clear",attention.ready.map(id=>index.get(id)),
    t=>[t.name,who(t,t.start)]);
  group("Other open decisions",tasks.filter(t=>t.kind==="decision"&&t.status!=="Done"&&t.status!=="Blocked"&&t.status!=="In progress"),
    t=>[t.name,t.status+" · "+who(t)]);
  if(attention.waiting.length){
    const fold=add(root,"details","managerFold");
    add(fold,"summary","",attention.waiting.length+" waiting on dependencies");
    for(const id of attention.waiting){
      const task=index.get(id),row=add(fold,"div","managerRow");
      add(row,"strong","",task.name);
      add(row,"span","","Needs "+waitingNames(task,index));
    }
  }
  const agents=team.filter(m=>m.type==="agent");
  if(agents.length){
    const fold=add(root,"details","managerFold");
    add(fold,"summary","",agents.length+(agents.length===1?" AI teammate profile":" AI teammate profiles"));
    for(const agent of agents){
      const row=add(fold,"div","managerRow");
      add(row,"strong","",agent.name);
      add(row,"span","",agent.supervisor?"Supervised by "+agent.supervisor:"No supervisor");
    }
  }
}

function drawReport(root,report,changes){
  root.replaceChildren();
  const stats=add(root,"div","managerStats");
  for(const label of ["Done","In progress","Blocked","Planned"]){
    const stat=add(stats,"div");
    add(stat,"b","",report.counts[label]);
    add(stat,"span","",label);
  }
  const owner=report.supervisor?"Human owner · "+report.supervisor:"One human owner is required for polling.";
  add(root,"p","managerOwner",owner);
  if(document.body.dataset.managerBaseline&&!shared&&!report.fromStorage&&!unsaved){
    add(root,"p","managerEvidence",document.body.dataset.managerBaseline);
  }
  if(report.attention.unsupervised.length)add(root,"p","warning","Missing supervisor · "+report.attention.unsupervised.join(", "));
  if(changes){
    add(root,"h3","",changes.length?"Since the last check":"No reported changes since the last check");
    for(const item of changes)add(root,"p","",item.name+" · "+item.change);
  }
  managerSections(root,report);
  add(root,"p","managerScope","Based on recorded work. AI teammate activity, approvals and deployments are unverified.");
}

function openManager(){
  if(previewSession)return;
  const loopback=shared&&location.hostname==="127.0.0.1"&&location.pathname.startsWith("/plan/");
  const id=cloudflareProject&&document.body.dataset.managerId;
  const path=id?(onlinePlan?"/workspace":"/projects")+"/task-manager/"+id:
    loopback?location.pathname+"/task-manager":null;
  const canPoll=!!id||loopback||(!shared&&!!storeForPage&&!unsaved);
  const source=id?"Saved plan #"+id:loopback?"Shared plan":canPoll?"Browser copy":"Open copy";
  showPanel(plan.name,"RUDI Task Manager","Read only · "+source,palette[0][0]);
  add(content,"p","managerHelp","Review recorded progress, blockers and handoffs. Checks stop when you leave this report.");
  if(cloudflareProject&&document.body.dataset.activity==="enabled"&&typeof openHistory==="function")
    add(content,"p","managerHelp","For saved changes, open More → Activity log.");
  const controls=add(content,"div","managerControls");
  const refresh=action(controls,"Check now",check,"saveEdit");
  const cadence=add(controls,"select");
  cadence.setAttribute("aria-label","Check frequency");
  add(cadence,"option","","Manual").value="0";
  for(const minutes of checkMinutes){
    const label=({1:"Every minute",60:"Hourly",1440:"Daily",10080:"Weekly"})[minutes]||"Every "+minutes+" minutes";
    add(cadence,"option","",label).value=minutes;
  }
  if(!canPoll)cadence.hidden=true;
  const status=add(content,"div","managerStatus");
  status.setAttribute("role","status");
  const output=add(content,"div","managerReport");
  const controller=new AbortController();
  let timer,previous;
  const initial=taskReport(plan);
  function schedule(){
    clearTimeout(timer);
    if(!previous||controller.signal.aborted)return;
    const time=new Date(previous.checkedAt).toLocaleString();
    const interval=canPoll&&previous.supervisor?Number(cadence.value):0;
    const next=new Date(Date.now()+interval*60000).toLocaleString();
    status.textContent="Checked "+time+(interval?" · Next "+next+" · Close to stop polling":"");
    if(interval)timer=setTimeout(check,interval*60000);
  }
  async function check(){
    clearTimeout(timer);
    refresh.disabled=cadence.disabled=true;
    status.textContent="Checking…";
    try{
      const report=await currentReport(path,controller.signal);
      if(controller.signal.aborted||!output.isConnected)return;
      if(id&&report.planId!==Number(id))throw Error("Plan changed");
      if(previous?.fromStorage&&!report.fromStorage)throw Error("Missing saved copy");
      if(report.type!==initial.type||report.project!==initial.project||report.supervisor!==initial.supervisor)throw Error("Selection changed");
      drawReport(output,report,previous?reportChanges(previous,report):null);
      previous=report;
      cadence.disabled=!canPoll||!report.supervisor;
      schedule();
    }catch{
      if(controller.signal.aborted)return;
      cadence.value="0";
      output.replaceChildren();
      status.textContent="Check stopped. Verify the plan, owner and connection before retrying.";
    }finally{refresh.disabled=false}
  }
  cadence.onchange=schedule;
  function stop(){
    clearTimeout(timer);
    controller.abort();
    output.replaceChildren();
  }
  panel.addEventListener("close",stop,{once:true,signal:controller.signal});
  check();
  return stop;
}
