const percent = n => (n * 100 / days) + "%";
function guide(container, cls, left, width) {
  const el = add(container,"i",cls);
  el.setAttribute("aria-hidden","true");
  el.style.left = percent(left);
  if (width) el.style.width = percent(width);
}

const folded=new Set();
let first, days, grid, tasks;
const monthLabel=new Intl.DateTimeFormat("en-US",{month:"long",timeZone:"UTC"});
const monthShort=new Intl.DateTimeFormat("en-US",{month:"short",timeZone:"UTC"});
function shortDate(date) {
  if(date&&typeof cloudDate==="function")return cloudDate(date);
  if(!date)return "—";
  return monthShort.format(Date.parse(date))+" "+Number(date.slice(-2));
}
function rangeLabel(t) {
  if(typeof cloudRange==="function")return cloudRange(t);
  if(!t.start||!t.end)return t.start?"From "+shortDate(t.start):t.end?"Due "+shortDate(t.end):"Unscheduled";
  if(t.start===t.end) return shortDate(t.start);
  if(t.start.slice(0,7)===t.end.slice(0,7)) return shortDate(t.start)+"–"+Number(t.end.slice(-2));
  return shortDate(t.start)+" – "+shortDate(t.end);
}
function span(start,end) {
  return [(Date.parse(start)-first)/DAY,(Date.parse(end)-Date.parse(start))/DAY+1];
}
function calendarGrid() {
  if(typeof cloudGrid==="function")return cloudGrid();/* EDIT */
  if(editing&&plan.type==="role")return roleGrid();/* /EDIT */
  const [begin,end]=bounds(plan);
  first=Date.parse(begin);
  days=(Date.parse(end)-first)/DAY+1;
  const months=get("months"),weeks=get("weeks");
  months.replaceChildren();
  weeks.replaceChildren();
  const fragment=document.createDocumentFragment();
  const widths=[];
  for (let d=0;d<days;d++) {
    const date=new Date(first+d*DAY);
    const n=date.getUTCDate();
    const weekday=date.getUTCDay();
    if (n===1) {
      add(months,"span","",monthLabel.format(date));
      widths.push(new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate()+"fr");
      guide(fragment,"monthline",d);
      guide(weeks,"monthline",d);
    }
    if (weekday===0 || weekday===6) guide(fragment,"weekend",d,1);
    if (weekday===1) {
      const tick=add(weeks,"span","",n);
      tick.style.left=percent(Math.min(days-2,Math.max(2,d+.5)));
      if (n!==1) guide(fragment,"monday",d);
    }
  }
  months.style.gridTemplateColumns=widths.join(" ");
  const crosses=begin.slice(0,4)!==end.slice(0,4);
  get("period").textContent=monthShort.format(first)+(crosses?" "+begin.slice(0,4):"")+" – "+
    monthShort.format(Date.parse(end))+" "+end.slice(0,4);
  return fragment;
}
const rows=new Map();
function scheduleIssues(task) {
  return tasks.filter(other =>
    (task.needs.includes(other.id) && other.end>=task.start) ||
    (other.needs.includes(task.id) && task.end>=other.start));
}
function setView(isList) {
  get("chart").classList.toggle("listing",isList);
  get("chart").setAttribute("aria-label",isList?"Task list":"Gantt chart");
  get("ganttTab").setAttribute("aria-pressed",String(!isList));
  get("listTab").setAttribute("aria-pressed",String(isList));
  if(!isList&&typeof cloudBar==="function"&&tasks.some(t=>t.schedule?.length)){
    get("hint").textContent="Drag a bar to move it or pull an edge to change dates.";
    return;
  }
  get("hint").textContent=!tasks.length?"":!editing?"Select a work item for dates and dependencies.":isList?"Select a row to rename or edit a work item.":
    "Drag to move a bar or pull its edges to resize it.";
}
function positionBar(parts,t) {
  if(typeof cloudBar==="function")return cloudBar(parts,t);
  if(!t.start||!t.end){
    parts.bar.hidden=true;
    parts.when.textContent=rangeLabel(t);
    parts.when.style.left="6px";
    return;
  }
  const [raw,length]=span(t.start,t.end);/* EDIT */
  if(editing&&plan.type==="role"&&(raw>=days||raw+length<=0)){
    parts.bar.hidden=true;
    parts.when.textContent=rangeLabel(t);
    parts.when.style.left="6px";
    parts.when.style.right="";
    return;
  }
  parts.bar.hidden=false;/* /EDIT */
  // A reviewed estimate can start before the visible quarter.
  const start=Math.max(0,raw);
  const width=Math.max(0,/* EDIT */editing&&plan.type==="role"?Math.min(days-start,length+raw-start):/* /EDIT */raw+length-start);
  const milestone=singleDay(t);
  const {bar,when}=parts;
  bar.style.left=percent(start+(milestone ? .5 : 0));
  if (!milestone) bar.style.width=percent(width);
  const right=start+width;
  const before=start>days-right;
  const space=before?days-start:right;
  when.textContent=rangeLabel(t);
  when.style.left="";
  when.style.right="";
  when.classList.toggle("inside",width>=days*.5);
  if (width>=days*.5) {
    when.style.left=percent(start+width/2);
  } else {
    when.style[before?"right":"left"]="calc("+percent(space)+" + "+(milestone?12:8)+"px)";
  }
}
function updateRow(t) {
  const parts=rows.get(t.id);
  const {row,lead,flag,owner,from,to,badge,statusMark}=parts;
  parts.title.textContent=t.name;
  const issues=scheduleIssues(t);
  const issueLabel=issues.length?"Check dates against "+issues.map(item=>item.name).join(", "):"";
  const label=t.assignee||t.lead||"Unassigned";
  lead.textContent=label;
  lead.title=t.assignee?[label,t.lead].filter(Boolean).join(" · "):label;
  flag.hidden=!issueLabel;
  flag.title=issueLabel;
  owner.textContent=t.assignee||"Unassigned";
  owner.classList.toggle("muted",!t.assignee);
  owner.title=owner.textContent;
  from.textContent=shortDate(t.start);
  to.textContent=shortDate(t.end);
  badge.textContent=t.status;
  statusMark.textContent=["","◐","⊘","✓"][statuses.indexOf(t.status)];
  statusMark.title=t.status;
  row.dataset.state=String(statuses.indexOf(t.status));
  row.setAttribute("aria-label",[t.parentId?"Subtask of "+tasks.find(p=>p.id===t.parentId).name:"",t.name,t.lead,t.assignee||"Unassigned",rangeLabel(t),t.status,issueLabel,editing?"edit task":"view details"].filter(Boolean).join(", "));
  positionBar(parts,t);
}
// View choices are shared by Gantt and Tasks for this page only.
const expandedTasks=new Set();
const phaseRows=new Map();
let activePhase="";
const branches=new Map();

function syncFolds() {
  for(const [id,{list,control,task}] of branches){
    const closed=!expandedTasks.has(id);
    list.hidden=closed;
    control.setAttribute("aria-expanded",String(!closed));
    const label=(closed?"Expand":"Collapse")+" subtasks for "+task.name;
    control.setAttribute("aria-label",label);
    control.title=label;
  }
}

function foldSection(name,closed){
  const {body,fold}=phaseRows.get(name);
  if(closed)folded.add(name);else folded.delete(name);
  body.hidden=closed;
  fold.setAttribute("aria-expanded",String(!closed));
}

function setExpansion(open){
  for(const [name,{section}] of phaseRows){
    if(!section.hidden)foldSection(name,!open);
  }
  for(const [id,{task}] of branches){
    if(activePhase&&task.group!==activePhase)continue;
    if(open)expandedTasks.add(id);else expandedTasks.delete(id);
  }
  syncFolds();
  get("chart").scrollTop=0;
}
get("expandAll").onclick=()=>setExpansion(true);
get("collapseAll").onclick=()=>setExpansion(false);

function addChevron(fold) {
  const arrow = document.createElementNS("http://www.w3.org/2000/svg","svg");
  arrow.setAttribute("viewBox","0 0 24 24");
  arrow.setAttribute("aria-hidden","true");
  const path = document.createElementNS(arrow.namespaceURI,"path");
  path.setAttribute("d","m6 9 6 6 6-6");
  arrow.append(path);
  fold.append(arrow);
}
function renderBranch(body,task,children) {
  const line=add(body,"div","taskLine parentTask");
  const control=button(line,"taskFold","Subtasks for "+task.name,()=>{
    if(expandedTasks.has(task.id))expandedTasks.delete(task.id);else expandedTasks.add(task.id);
    syncFolds();
  });
  addChevron(control);
  renderTask(line,task);
  const count=children.filter(child=>child.status==="Done").length;
  const progress=add(line.querySelector(".name"),"span","childCount",count+" / "+children.length);
  progress.title=count+" of "+children.length+" subtasks done";
  progress.id="progress-"+task.id;
  control.setAttribute("aria-describedby",progress.id);
  const list=add(body,"div","subtasks");
  list.id="children-"+task.id;
  list.setAttribute("role","group");
  list.setAttribute("aria-label","Subtasks of "+task.name);
  control.setAttribute("aria-controls",list.id);
  branches.set(task.id,{list,control,task});
  for(const child of children)renderTask(add(list,"div","taskLine subtask"),child);
  if(!editing)return;
  const create=button(list,"addSubtask","Add subtask to "+task.name,()=>showTask(null,task.assignee,task.group,task));
  create.setAttribute("aria-haspopup","dialog");
  create.textContent="＋ Add subtask";
}
function renderTask(line,t) {
  const milestone=singleDay(t);
  const css={work:"",decision:"gate",estimate:"ship",meeting:"session"}[t.kind];
  const row=add(line,"button","columns job "+css);
  row.type="button";
  row.dataset.task=t.id;
  const name=add(row,"span","name");
  const flag=add(name,"span","clash","!");
  const statusMark=add(name,"span","statusMark");
  if (milestone) add(name,"i","symbol");
  const title=add(name,"span","taskTitle");
  const slot=add(row,"span","lead");
  const lead=add(slot,"span","assigneeLabel");
  const lane=add(row,"span","track");
  lane.append(grid.cloneNode(true));
  const bar=add(lane,"i","mark "+t.kind+(milestone?" symbol":""));
  if(editing)bar.title=milestone?"Drag to move the date":"Drag to move · Pull either edge to resize";
  if (editing&&!milestone) {
    for (const edge of ["start","end"]) {
      const grip=add(bar,"i","grip");
      grip.dataset.edge=edge;
      grip.title=edge==="start"?"Drag to change start":"Drag to change finish";
    }
  }
  const when=add(lane,"span","when");
  add(row,"span","listOnly teamCell",t.lead);
  const owner=add(row,"span","listOnly personCell");
  const from=add(row,"span","listOnly fromCell");
  const to=add(row,"span","listOnly endCell");
  const badge=add(add(row,"span","listOnly statusCell"),"span","badge");
  const parts={row,title,lane,bar,when,lead,flag,owner,from,to,badge,statusMark};
  rows.set(t.id,parts);
  updateRow(t);
  if(editing)enableDragging(t,parts);
  else{
    row.setAttribute("aria-haspopup","dialog");
    row.onclick=()=>showTask(t);
  }
}
function renderGroup(g,index,children) {
  const section = add(get("rows"),"section","group");
  section.dataset.group=String(index);
  section.style.setProperty("--tone","var(--phase-"+index+", "+g.ink+")");
  section.style.setProperty("--tint","var(--phase-tint-"+index+", "+g.tint+")");
  const heading = add(section,"h3","phaseHeading");
  const fold=button(heading,"fold",g.name,()=>foldSection(g.name,!body.hidden));
  const body=add(section,"div");
  body.id="phase-"+index;
  phaseRows.set(g.name,{section,body,fold});
  foldSection(g.name,folded.has(g.name));
  fold.setAttribute("aria-controls",body.id);
  // Keep an explicit phase number, including zero, instead of adding a second one.
  if (!/^(?:phase\s+)?\d+\s*(?:[·:–—-]|$)/i.test(g.name))
    add(fold,"span","seq",String(index+1).padStart(2,"0"));
  add(fold,"span","",g.name);
  addChevron(fold);
  if(editing){
    const rename=button(heading,"phaseRename","Rename section "+g.name,()=>showSection(g.name));
    rename.title="Rename section";
    rename.textContent="Rename";
    const create=button(heading,"phaseAdd","Add task to "+g.name,()=>showTask(null,"",g.name));
    create.textContent="+ Add task";
    create.setAttribute("aria-haspopup","dialog");
  }
  const roots=tasks.filter(t=>!t.parentId && t.group===g.name);
  for(const root of roots){
    if(children.has(root.id))renderBranch(body,root,children.get(root.id));
    else renderTask(add(body,"div","taskLine"),root);
  }
  if(!roots.length)add(body,"p","emptySection","No tasks yet. Choose + Add task to get started.");
}

function bindFilter(phases){
  const filter=get("filter");
  filter.replaceChildren();
  add(filter,"option","","All sections").value="all";
  phases.forEach((name,i)=>add(filter,"option","",name).value=String(i));
  filter.hidden=phases.length<2;
  get("workLabel").hidden=!filter.hidden;
  get("foldActions").hidden=filter.hidden&&!branches.size;
  if(!editing)filter.setAttribute("aria-label","Workstream");
  if(filter.hidden||!phaseRows.has(activePhase))activePhase="";
  filter.value=activePhase?String(phases.indexOf(activePhase)):"all";
  function apply(){
    filter.title=activePhase||"All sections";
    for(const [name,{section}] of phaseRows)section.hidden=!!activePhase&&name!==activePhase;
  }
  filter.onchange=()=>{
    const name=phases[filter.value];
    if(name)foldSection(name,false);
    activePhase=filter.hidden?"":name||"";
    apply();
    get("chart").scrollTop=0;
  };
  apply();
}
