// The server selects the visible task fields and classifies personal assignments.
const dayKey=()=>{
  const now=new Date();
  return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
};
const fmtDate=day=>day?new Date(day+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric"}):"No date";
const activeWork=t=>t.status!=="Done";
const byDate=(a,b)=>(a.end||"~").localeCompare(b.end||"~");
const priorityOrder=["Urgent","High","Normal","Low"];
const byWorkPriority=(a,b)=>priorityOrder.indexOf(a.priority??"Normal")-priorityOrder.indexOf(b.priority??"Normal")||byDate(a,b);
const workHref=t=>t.href+"#task-"+encodeURIComponent(t.id);
const assigneeText=t=>t.assignee===undefined?"":(" · "+(t.assignee||"Unassigned"));
const profileHref=m=>m.href+(m.planRevision?"#team/"+m.index+"/"+encodeURIComponent(m.planRevision):"#team");

const marks={
  edit:"m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14 6l4 4",
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  filter:"M3 8h4 M11 8h10 M3 16h10 M17 16h4 M7 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M13 16a2 2 0 1 0 4 0a2 2 0 1 0-4 0"
};
function mark(parent,key){
  const ns="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(ns,"svg");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS(ns,"path");
  path.setAttribute("d",marks[key]);
  svg.append(path);
  parent.append(svg);
}
function surface(parent,title,href,label){
  const box=node(parent,"section",undefined,"workBlock");
  const head=node(box,"div",undefined,"blockTop");
  node(head,"h2",title);
  if(href)link(head,label,href);
  return box;
}
function metric(parent,title,total,open){
  const el=button(parent,"",open,"metric");
  node(el,"span",title);
  node(el,"strong",String(total));
}

function workView(plans,mine,today=dayKey()){
  const visible=mine?plans.filter(p=>p.me):plans;
  const people=visible.flatMap(p=>p.members);
  const agents=people.filter(m=>m.type==="agent"&&(!mine||m.supervised));
  const schedule=visible.flatMap(p=>p.tasks);
  // Personal priorities use direct assignments. Supervised tasks keep their own list.
  const tasks=mine?schedule.filter(t=>t.mine==="direct"):schedule;
  const supervised=mine?schedule.filter(t=>t.mine==="supervised"&&activeWork(t)).sort(byWorkPriority):[];
  return {agents,visible,tasks,open:tasks.filter(activeWork).sort(byWorkPriority),supervised,
    humans:people.filter(m=>m.type==="human"),today};
}
function lineText(row,name,detail){
  const text=node(row,"span",undefined,"lineText");
  node(text,"strong",name);
  node(text,"span",detail);
}
function workLine(parent,t,tag,state,date){
  const a=link(parent,"",workHref(t),"workLine");
  lineText(a,t.name,(t.priority?t.priority+" priority · ":"")+t.initiative+(date?"":assigneeText(t)));
  const end=node(a,"span",undefined,"workEnd");
  node(end,"span",tag,"state "+state);
  if(date)node(end,"span",date);
}
function previewRows(box,title,items,draw,empty){
  if(!items.length)node(box,"p",empty);
  for(const item of items.slice(0,4))draw(box,item);
  if(items.length>4)button(box,"View all "+items.length,()=>{
    const dialog=panelFor(title);
    for(const item of items)draw(dialog,item);
  },"viewAll").setAttribute("aria-label","View all "+items.length+" · "+title);
}
function attention(parent,view){
  const title="Needs attention";
  const box=surface(parent,title);
  const list=view.open.filter(t=>t.status==="Blocked"||
    (t.end&&(t.end<view.today||t.kind==="decision"&&t.end===view.today)));
  previewRows(box,title,list,(area,t)=>{
    const due=t.end===view.today?"Today":fmtDate(t.end);
    if(t.status==="Blocked")workLine(area,t,"Blocked","block",due);
    else if(t.kind==="decision")workLine(area,t,"Decision","decision",due);
    else workLine(area,t,"Overdue","overdue",due);
  },"No work needs attention today.");
}

const milestoneDay=t=>t.status==="Done"&&t.completedOn||t.end;
function milestoneLine(parent,t){
  const day=milestoneDay(t);
  const row=link(parent,"",workHref(t),"workLine");
  const fallback=!activeWork(t)&&!t.completedOn?" · Scheduled date":"";
  lineText(row,t.name,t.initiative+fallback);
  const date=node(row,"time",fmtDate(day),"workEnd");
  date.dateTime=day;
  date.title=(t.completedOn?"Completed ":"Scheduled ")+updatedLabel(day+"T12:00");
}
function milestones(parent,view){
  const box=surface(parent,"Milestones");
  const switcher=node(box.firstChild,"div",undefined,"switchView");
  switcher.setAttribute("role","group");
  switcher.setAttribute("aria-label","Milestone dates");
  const rows=node(box,"div",undefined,"milestoneRows");
  const events=view.tasks.filter(t=>t.kind==="decision"||t.kind==="meeting");
  const upcoming=node(switcher,"button","Upcoming");
  const recent=node(switcher,"button","Recent");
  function show(done){
    upcoming.setAttribute("aria-pressed",String(!done));
    recent.setAttribute("aria-pressed",String(done));
    rows.replaceChildren();
    const items=done?events.filter(t=>!activeWork(t)&&milestoneDay(t)&&milestoneDay(t)<=view.today)
      .sort((a,b)=>milestoneDay(b).localeCompare(milestoneDay(a))):
      events.filter(t=>activeWork(t)&&t.end>=view.today).sort(byDate);
    const title=done?"Recent milestones":"Upcoming milestones";
    previewRows(rows,title,items,milestoneLine,done?"No completed milestones.":"No upcoming dates.");
  }
  upcoming.type=recent.type="button";
  upcoming.onclick=()=>show(false);
  recent.onclick=()=>show(true);
  show(false);
}

function teamProgress(parent,plans,directory){
  const box=surface(parent,"Active teams","#team","View team →");
  // Portal and standalone summaries have no lifecycle status. Only use visible schedules.
  const active=plans.filter(p=>p.teamVisible&&p.members.length&&
    (p.status==="Active"||p.status===undefined&&p.scheduleVisible&&p.done<p.total));
  previewRows(box,"Active teams",active,(area,p)=>{
    const href=directory?"#team/initiative/"+encodeURIComponent(p.slug):planHref(p)+"#team";
    const row=link(area,"",href,"workLine teamProgress");
    const humans=p.members.filter(m=>m.type==="human").length;
    const agents=p.members.filter(m=>m.type==="agent").length;
    lineText(row,p.name,humans+(humans===1?" person":" people")+" · "+countLabel(agents,"AI agent"));
    planProgress(row,p);
  },"No visible teams on active initiatives.");
}

function portfolioSummary(parent,view,allPlans,units,mine,single){
  const destination=single?openPlanHref(allPlans[0]):"#portfolio";
  const box=single?surface(parent,"Initiative",destination,"Open initiative →"):
    surface(parent,"Portfolio",destination,"View portfolio →");
  if(!single&&units?.enabled){
    for(const unit of [...units.items,{id:"none",name:"No business unit"}]){
      const count=portfolioMatches(allPlans,unit.id,"Current").length;
      if(!count)continue;
      const row=link(box,"","#portfolio/unit/"+encodeURIComponent(unit.id),"workLine unitSummary");
      node(row,"strong",unit.name);
      node(row,"span",countLabel(count,"initiative"));
    }
  }
  const metrics=node(box,"div",undefined,"metrics");
  if(mine){
    const decisions=view.open.filter(t=>t.kind==="decision");
    metric(metrics,"My initiatives",view.visible.length,()=>initiativeList(view.visible));
    metric(metrics,"My open tasks",view.open.length,()=>workList("My open tasks",view.open));
    metric(metrics,"My decisions",decisions.length,()=>workList("My decisions",decisions));
    metric(metrics,"AI teammates I supervise",humanCount(view.agents),()=>peopleList(view.agents));
    return;
  }
  metric(metrics,view.visible.length===allPlans.length?"Initiatives":"Current initiatives",
    view.visible.length,()=>location.assign(destination));
  metric(metrics,"People",humanCount(view.humans),()=>location.assign("#team/type/Human"));
  metric(metrics,"AI teammates",humanCount(view.agents),()=>location.assign("#team/type/Agent"));
  metric(metrics,"Open tasks",view.open.length,()=>workList("Open tasks",view.open));
  if(single||!allPlans.some(p=>p.status!==undefined))return;
  const legend=node(box,"div",undefined,"statusSummary");
  let unknown=allPlans.length;
  for(const status of initiativeStates){
    const count=allPlans.filter(p=>p.status===status).length;
    unknown-=count;
    const a=link(legend,"","#portfolio/"+status);
    node(a,"span",status);
    node(a,"strong",String(count));
  }
  if(unknown)node(box,"p","Status unavailable for "+countLabel(unknown,"initiative")+".","countNote");
}

function supervision(layout,view){
  const work=surface(layout,"Work I supervise");
  previewRows(work,"Work I supervise",view.supervised,(area,t)=>{
    workLine(area,t,t.status,t.status==="Blocked"?"block":"clock");
  },"No visible open work for AI teammates.");
  const agents=surface(layout,"AI teammates I supervise");
  previewRows(agents,"AI teammates I supervise",view.agents,(area,agent)=>{
    const row=link(area,"",profileHref(agent),"workLine");
    lineText(row,agent.name,agent.initiative);
  },"No supervised AI teammates in linked initiatives.");
}

function overview(plans,mine,creator,local,allPlans,{directory=false,units,single=false,countNote}={}){
  const view=workView(plans,mine,local?.today);
  const top=node(root,"div",undefined,"overviewTop");
  const toggle=node(top,"div",undefined,"switchView");
  toggle.setAttribute("role","group");
  toggle.setAttribute("aria-label","Show work");
  for(const [label,tab] of [["Organization","overview"],["My work","my-work"]]){
    const a=link(toggle,label,"#"+tab);
    if((tab==="my-work")===mine)a.setAttribute("aria-current","page");
  }
  node(top,"span",updatedLabel(view.today+"T12:00"),"todayLabel");
  if(creator)creationMenu(top);
  if(!allPlans.length){
    node(root,"h2","No initiatives yet","groupTitle");
    node(root,"p",creator?"Create or import your first initiative.":"Initiatives appear after you accept an invitation.");
    return;
  }
  const unlinked=plans.filter(p=>p.teamVisible&&!p.me).length;
  if(mine&&unlinked){
    const note=node(root,"p",undefined,"coverage");
    node(note,"span",view.visible.length?countLabel(unlinked,"initiative")+" without a linked profile. ":"No linked team profile. ");
    const settings=document.body.classList.contains("workspaceHome")?"#settings/profile":"#settings";
    link(note,"Review profile links in Settings",settings);
  }
  if(mine&&!view.visible.length){
    if(!unlinked)node(root,"p","My work requires access to a linked team profile.","coverage");
    return;
  }
  const layout=node(root,"div",undefined,"overviewLayout");
  attention(layout,view);
  teamProgress(layout,view.visible,directory);
  milestones(layout,view);
  portfolioSummary(layout,view,allPlans,units,mine,single);
  if(mine)supervision(layout,view);
  const coverage=[];
  if(!mine&&plans.length!==allPlans.length)coverage.push("Overview totals exclude archived initiatives.");
  if(!mine)coverage.push(countNote??local?.countNote??"Shared profiles and confirmed sign-ins count once. Other profiles count separately.");
  if(view.visible.some(p=>!p.scheduleVisible))coverage.push("Only visible schedules are included.");
  if(view.visible.some(p=>p.type==="role"&&p.scheduleVisible))coverage.push("Operations include saved work across all weeks.");
  if(coverage.length)node(root,"p",coverage.join(" "),"countNote");
}
