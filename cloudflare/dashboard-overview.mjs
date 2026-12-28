// The server selects the visible task fields and classifies personal assignments.
const dayKey=()=>{
  const now=new Date();
  return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
};
const fmtDate=day=>day?new Date(day+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric"}):"No date";
const activeWork=t=>t.status!=="Done";
const byDate=(a,b)=>(a.end||"~").localeCompare(b.end||"~");
const workHref=t=>t.href+"#task-"+encodeURIComponent(t.id);
const peopleOn=t=>(t.assignee||"").split(",").map(s=>s.trim()).filter(Boolean);
const assigneeText=t=>t.assignee===undefined?"":(" · "+(t.assignee||"Unassigned"));
const profileHref=m=>m.href+(m.planRevision?"#team/"+m.index+"/"+encodeURIComponent(m.planRevision):"#team");

const marks={
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  filter:"M3 8h4 M11 8h10 M3 16h10 M17 16h4 M7 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M13 16a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  plans:"M3 6h7l2 2h9v12H3z M3 6V4h7l2 2h7v2",
  people:"M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3.5 3.5 0 0 1 0 7 M17 14q5 1 5 6",
  agent:"M4 7h16v13H4z M12 7V3 M10 3h4 M8.5 12v2 M15.5 12v2 M1.5 12v3 M22.5 12v3",
  tasks:"M9 5h12 M9 12h12 M9 19h12 M2 4l2 2 2.5-3 M2 11l2 2 2.5-3 M2 18l2 2 2.5-3",
  decision:"M12 2l10 10-10 10L2 12z M12 8v5 M12 16h.01",
  block:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M6 6l12 12",
  clock:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2"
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
function metric(parent,title,total,icon,open){
  const el=button(parent,"",open,"metric");
  const label=node(el,"span");
  mark(label,icon);
  node(label,"span",title);
  node(el,"strong",String(total));
  node(el,"i","↗");
}

function workView(plans,mine,today=dayKey()){
  const visible=mine?plans.filter(p=>p.me):plans;
  const people=visible.flatMap(p=>p.members);
  const agents=people.filter(m=>m.type==="agent"&&(!mine||m.supervised));
  const tasks=visible.flatMap(p=>p.tasks).filter(t=>activeWork(t)&&(!mine||t.mine)).sort(byDate);
  return {agents,visible,open:tasks,direct:t=>t.mine==="direct",
    humans:people.filter(m=>m.type==="human"),today};
}
function workLine(parent,t,tag,icon){
  const a=link(parent,"",workHref(t),"workLine");
  const token=node(a,"span",undefined,"symbol "+icon);
  mark(token,icon);
  const body=node(a,"span",undefined,"lineText");
  node(body,"strong",t.name);
  node(body,"span",t.initiative+assigneeText(t));
  node(a,"span",tag,"state "+icon);
}
function attention(parent,view,mine){
  const direct=view.open.filter(view.direct);
  const list=mine?direct:view.open.filter(t=>t.status==="Blocked"||t.end&&t.end<view.today||
    (t.kind==="decision"&&t.end&&t.end<=view.today));
  const box=surface(parent,mine?"Assigned to me":"Needs attention");
  if(!list.length)node(box,"p",mine?"No open assignments.":"No work needs attention today.");
  for(const t of list.slice(0,5)){
    if(t.status==="Blocked")workLine(box,t,"Blocked","block");
    else if(t.kind==="decision")workLine(box,t,"Decision","decision");
    else if(t.end&&t.end<view.today)workLine(box,t,"Overdue","clock");
    else workLine(box,t,fmtDate(t.end),"clock");
  }
  if(list.length>5)button(box,"View all "+list.length,()=>workList("Open work",list),"viewAll");
}
function milestones(parent,view,mine){
  const box=surface(parent,mine?"Upcoming deadlines":"Upcoming milestones");
  const events=view.open.filter(t=>t.end>=view.today&&(mine||t.kind==="decision"||t.kind==="meeting"));
  if(!events.length)node(box,"p","No upcoming dates.");
  for(const t of events.slice(0,4)){
    const row=link(box,"",workHref(t),"workLine");
    const date=node(row,"span",undefined,"miniDate");
    const [month,day]=fmtDate(t.end).split(" ");
    node(date,"span",month);
    node(date,"b",day);
    const body=node(row,"span",undefined,"lineText");
    node(body,"strong",t.name);
    node(body,"span",t.initiative+assigneeText(t));
    node(row,"span","→","arrow");
  }
  if(events.length>4)button(box,"All dates",()=>workList("Upcoming dates",events),"viewAll");
}
function teamProgress(parent,plans){
  const box=surface(parent,"Active teams","#team","View team →");
  node(box,"p","Groups with open work. Set a team group on a person or AI teammate in Team.");
  const groups=new Map();
  for(const p of plans){
    // A person's name is meaningful only within this initiative. Count a shared task once per group.
    const byMember=new Map();
    for(const member of p.members){
      const key=member.teamGroup||"";
      if(!groups.has(key))groups.set(key,{people:new Set(),agent:0,total:0,done:0});
      const group=groups.get(key);
      if(member.type==="human")group.people.add(member.displayGroup||member.identity||member);
      else if(member.type==="agent")group.agent++;
      byMember.set(member.name,group);
    }
    for(const t of p.tasks){
      const assigned=new Set(peopleOn(t).map(name=>byMember.get(name)));
      for(const group of assigned)if(group){
        group.total++;
        if(!activeWork(t))group.done++;
      }
    }
  }
  for(const [key,{people,agent,total,done}] of groups){
    const human=people.size;
    if(done===total)continue;
    const name=key||"No team assigned";
    const row=link(box,"","#team/group/"+encodeURIComponent(key),"teamProgress");
    const info=node(row,"span",undefined,"lineText");
    node(info,"strong",name);
    node(info,"span",human+(human===1?" person":" people")+" · "+countLabel(agent,"AI teammate"));
    const meter=node(row,"span",undefined,"meter");
    const bar=node(meter,"progress");
    bar.max=total;
    bar.value=done;
    bar.setAttribute("aria-label",name+" tasks completed");
    node(meter,"span",done+" / "+total);
  }
  if(box.children.length===2)node(box,"p","No teams with visible open work.");
}


function recent(parent,view,mine){
  const box=surface(parent,mine?"AI teammates I supervise":"Recent activity");
  if(mine){
    if(!view.agents.length)node(box,"p","No supervised AI teammates in linked initiatives.");
    for(const agent of view.agents){
      const row=link(box,"",profileHref(agent),"workLine");
      mark(row,"agent");
      const info=node(row,"span",undefined,"lineText");
      node(info,"strong",agent.name);
      node(info,"span",[agent.role,agent.initiative].filter(Boolean).join(" · "));
    }
    return;
  }
  // Last saved is the only activity timestamp in a workspace summary.
  const updated=view.visible.filter(p=>p.edited_at).slice(0,5);
  for(const p of updated){
    const row=link(box,"",openPlanHref(p),"workLine event");
    mark(row,"clock");
    const info=node(row,"span",undefined,"lineText");
    node(info,"strong",p.name);
    node(info,"span","Last updated "+updatedLabel(p.edited_at));
  }
  if(!updated.length)node(box,"p","No recorded updates yet.");
}
function overview(plans,mine,creator,local,allPlans,{single=false,countNote}={}){
  const view=workView(plans,mine,local?.today);
  const top=node(root,"div",undefined,"overviewTop");
  const toggle=node(top,"div",undefined,"switchView");
  for(const [title,tab] of [["Organization","overview"],["My work","my-work"]]){
    const a=link(toggle,title,"#"+tab);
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
    link(note,"Review profile links in Settings","#settings");
  }
  if(mine&&!view.visible.length){
    if(!unlinked)node(root,"p","My work requires access to a linked team profile.","coverage");
    return;
  }
  const metrics=node(root,"div",undefined,"metrics");
  metric(metrics,mine?"My initiatives":"Initiatives",view.visible.length,"plans",
    ()=>mine?initiativeList(view.visible):single?location.assign(openPlanHref(allPlans[0])):location.assign("#portfolio"));
  if(mine){
    const assigned=view.open.filter(view.direct);
    const decisions=assigned.filter(t=>t.kind==="decision");
    metric(metrics,"My open tasks",assigned.length,"tasks",()=>workList("My open tasks",assigned));
    metric(metrics,"My decisions",decisions.length,"decision",()=>workList("My decisions",decisions));
    metric(metrics,"AI teammates I supervise",humanCount(view.agents),"agent",()=>peopleList(view.agents));
  }else{
    metric(metrics,"People",humanCount(view.humans),"people",()=>location.assign("#team/type/Human"));
    metric(metrics,"AI teammates",humanCount(view.agents),"agent",()=>location.assign("#team/type/Agent"));
    metric(metrics,"Open tasks",view.open.length,"tasks",()=>workList("Open tasks",view.open));
  }
  if(!mine&&!single&&allPlans.some(p=>p.status!==undefined)){
    const strip=node(root,"div",undefined,"statusSummary");
    for(const status of initiativeStates){
      const count=allPlans.filter(p=>p.status===status).length;
      const a=link(strip,"","#portfolio/"+status);
      node(a,"span",status,"statusLabel "+status);
      node(a,"strong",String(count));
    }
  }
  const coverage=[];
  if(!mine&&plans.length!==allPlans.length)coverage.push("Overview totals exclude archived initiatives.");
  if(!mine)coverage.push(countNote??local?.countNote??"Confirmed sign-ins count once. Unlinked profiles and AI teammate assignments count separately.");
  if(view.visible.some(p=>!p.scheduleVisible))coverage.push("Only visible schedules are included.");
  if(view.visible.some(p=>p.type==="role"&&p.scheduleVisible))coverage.push("Operations include saved work across all weeks.");
  if(coverage.length)node(root,"p",coverage.join(" "),"countNote");
  const layout=node(root,"div",undefined,"overviewLayout");
  const left=node(layout,"div",undefined,"overviewColumn");
  const right=node(layout,"div",undefined,"overviewColumn");
  attention(left,view,mine);
  milestones(left,view,mine);
  if(!mine)teamProgress(right,plans);
  else{
    const box=surface(right,"Work I supervise");
    const supervised=view.open.filter(t=>!view.direct(t));
    for(const t of supervised.slice(0,5))workLine(box,t,t.status,t.status==="Blocked"?"block":"clock");
    if(!supervised.length)node(box,"p","No visible open work for AI teammates.");
    if(supervised.length>5)button(box,"View all "+supervised.length,()=>workList("Work I supervise",supervised),"viewAll");
  }
  recent(right,view,mine);
}
