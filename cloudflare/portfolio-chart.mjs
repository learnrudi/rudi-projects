const single=item=>item.kind==="decision"||item.kind==="meeting";
const order=(a,b)=>a.from-b.from||a.to-b.to;
const countDone=items=>items.filter(item=>item.status==="Done").length;

function bar(track,from,to,cls){
  const item=make(track,"span",cls);
  item.style.left=timeline.position(from);
  item.style.width=100*(to-from+1)/timeline.days+"%";
  return item;
}

function marker(track,tasks){
  const node=make(track,"button","mark "+tasks[0].kind);
  node.style.left=timeline.position(tasks[0].from+.5);
  describe(node,tasks.map(t=>t.name+" · "+longDate.format(date(t.from))+" · "+t.status).join("\n"));
}

// Preserve gaps in each workstream instead of implying work on unscheduled days.
function summary(track,rows){
  const spans=[],events=new Map();
  for(const item of rows){
    if(single(item)){
      if(!events.has(item.from))events.set(item.from,[]);
      events.get(item.from).push(item);
      continue;
    }
    const last=spans.at(-1);
    if(last&&last.kind===item.kind&&item.from<=last.end+1)last.end=Math.max(last.end,item.to);
    else spans.push({start:item.from,end:item.to,kind:item.kind});
  }
  for(const period of spans){
    const rect=bar(track,period.start,period.end,"bar "+period.kind);
    describe(rect,rows[0].group+" · "+dates(period));
  }
  for(const items of events.values())marker(track,items.sort((a,b)=>a.kind.localeCompare(b.kind)));
}

function row(parent,kind){
  const line=make(parent,"div","lane "+kind);
  return [make(line,"div","caption"),make(line,"div","track")];
}

function taskRow(parent,item){
  const [label,track]=row(parent,"task");
  const period=dates({start:item.from,end:item.to});
  const title=make(label,"span","taskName",item.name);
  make(title,"span","taskDates",period);
  make(label,"small",item.status==="Blocked"?"blocked":"",item.status);
  if(single(item))return marker(track,[item]);
  const rect=bar(track,item.from,item.to,"bar "+item.kind);
  rect.classList.toggle("done",item.status==="Done");
  rect.classList.toggle("blocked",item.status==="Blocked");
  describe(rect,item.name+" · "+period+" · "+item.status);
}

function stream(parent,group,items,open){
  const [label,track]=row(parent,"stream");
  const control=make(label,"button","toggle");
  make(control,"span","chevron","›");
  make(control,"span","",group);
  make(label,"small","",countDone(items)+"/"+items.length+" done");
  const details=make(parent,"div","details");
  function expand(value){
    control.setAttribute("aria-expanded",String(value));
    details.hidden=!value;
    if(value&&!details.childElementCount)for(const task of items)taskRow(details,task);
  }
  expand(open);
  control.onclick=()=>expand(details.hidden);
  summary(track,items);
}

function projectRows(parent,project,index,mode){
  const {name,slug,rows,groups}=project;
  const block=make(parent,"section","portfolioGroup");
  block.setAttribute("aria-label",name);
  block.style.setProperty("--tone",["var(--phase-0,var(--deep-teal))","var(--phase-1,#3976d2)","var(--phase-2,#8254cc)","var(--phase-3,#bf477c)"][index%4]);
  const [label,track]=row(block,"total");
  const heading=make(label,"div","projectHeading");
  make(heading,"span","seq",String(index+1).padStart(2,"0"));
  const identity=make(heading,"div");
  const link=make(identity,"a","open",name);
  link.href="/projects/"+slug+"#gantt";
  link.title="Open "+name+" Gantt";
  const range=span(rows);
  if(!range){make(label,"small","","No scheduled tasks");return}
  const completed=countDone(rows);
  const caption=dates(range)+" · "+completed+"/"+rows.length+" done";
  make(label,"small","",completed+"/"+rows.length+" done");
  make(identity,"span","projectDates",dates(range));
  const overall=bar(track,range.start,range.end,"bar overall");
  make(overall,"i").style.width=100*completed/rows.length+"%";
  describe(overall,name+" · "+caption);
  if(mode==="milestones"){
    const items=rows.filter(item=>item.kind==="decision");
    if(!items.length)make(row(block,"task")[0],"span","","No milestones");
    for(const item of items)taskRow(block,item);
    return;
  }
  for(const group of groups){
    const items=rows.filter(item=>item.group===group);
    if(items.length)stream(block,group,items,mode==="all");
  }
}
