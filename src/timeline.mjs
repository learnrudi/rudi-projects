const percent = n => (n * 100 / days) + "%";
const folded=new Set();
let first, days, grid, tasks;
const monthShort=new Intl.DateTimeFormat("en-US",{month:"short",timeZone:"UTC"});
const shortDate=date=>date?cloudDate(date):"—";
const rangeLabel=t=>cloudRange(t);
function span(start,end) {
  return [(Date.parse(start)-first)/DAY,(Date.parse(end)-Date.parse(start))/DAY+1];
}
const rows=new Map();
// Only an in-memory view can add summary rows. They never become plan tasks.
const summaries=new WeakMap();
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
  if(editing||hosted)for(const {owner,lead,badge} of rows.values()){
    const key=isList?"list":"gantt";
    const disabled=editing?tabLevel(key)!=="edit":current.tabs[isList?"tasks":"gantt"]!=="edit"||current.tabs.team==="hidden";
    for(const button of editing?[owner,lead,badge]:[owner]){
      button.disabled=disabled;
      if(button.disabled)button.removeAttribute("aria-haspopup");
      else button.setAttribute("aria-haspopup","dialog");
    }
  }
  if(!isList&&typeof cloudBar==="function"&&tasks.some(t=>t.schedule?.length)){
    get("hint").textContent="Drag a bar to move it or pull an edge to change dates.";
    return;
  }
  get("hint").textContent=!tasks.length?"":!editing?"Select a work item for dates and dependencies.":isList?"Select a row to rename or edit a work item.":
    "Drag to move a bar or pull its edges to resize it.";
}
function positionBar(parts,t) {
  if(typeof cloudBar==="function")return cloudBar(parts,t);
  placeSchedule(parts,t);
}
function updateRow(t) {
  const parts=rows.get(t.id);
  const {row,lead,flag,owner,from,to,badge,statusMark}=parts;
  parts.title.textContent=t.name;
  const issues=t.needs===null?[]:scheduleIssues(t);
  const issueLabel=issues.length?"Check dates against "+issues.map(item=>item.name).join(", "):"";
  const role=taskRoles(t).join(", ");
  lead.textContent=role||(editing?"No role":"—");
  lead.classList.toggle("muted",!role);
  lead.title=lead.textContent;
  if(editing)lead.setAttribute("aria-label","Role for "+t.name+" · "+lead.textContent);
  if(editing)badge.setAttribute("aria-label","Status for "+t.name+" · "+t.status);
  flag.hidden=!issueLabel;
  flag.title=issueLabel;
  if(owner){
    owner.textContent=t.assignee||"Unassigned";
    owner.classList.toggle("muted",!t.assignee);
    owner.classList.toggle("agentName",peopleFor(t).some(name=>plan.team.some(m=>m.name===name&&m.type==="agent")));
    owner.title=owner.textContent;
    if(editing||hosted)owner.setAttribute("aria-label","Assignment for "+t.name+" · "+owner.textContent);
  }
  parts.compactRange.textContent=cloudRange(t);
  from.textContent=shortDate(t.start);
  to.textContent=shortDate(t.end);
  badge.textContent=t.status;
  statusMark.textContent=["","◐","⊘","✓"][statuses.indexOf(t.status)];
  statusMark.title=t.status;
  row.dataset.state=String(statuses.indexOf(t.status));
  parts.describe=(held="")=>parts.opener.setAttribute("aria-label",[t.parentId?"Subtask of "+tasks.find(p=>p.id===t.parentId).name:"",t.name,role,owner?.textContent,rangeLabel(t),t.status,issueLabel,held,editing?"edit task":"view details"].filter(Boolean).join(", "));
  parts.describe();
  positionBar(parts,t);
}
// View choices are shared by Gantt and Tasks for this page only.
const expandedTasks=new Set();
const phaseRows=new Map();
let activePhase="";
const branches=new Map();

function syncFolds() {
  for(const [id,{list,control,task}] of branches){
    const closed=!openBranches().has(id);
    list.hidden=closed;
    control.setAttribute("aria-expanded",String(!closed));
    const label=(closed?"Expand":"Collapse")+" subtasks for "+task.name;
    control.setAttribute("aria-label",label);
    control.title=label;
  }
  // A folded parent answers for the held work inside it.
  if(editing)markHeldRows();
}

function foldSection(name,closed){
  const {body,fold}=phaseRows.get(name);
  if(closed)closedSections().add(name);else closedSections().delete(name);
  body.hidden=closed;
  fold.setAttribute("aria-expanded",String(!closed));
}

function setExpansion(open){
  for(const [name,{section}] of phaseRows){
    if(!section.hidden)foldSection(name,!open);
  }
  for(const [id,{task}] of branches){
    if(activePhase&&task.group!==activePhase)continue;
    if(open)openBranches().add(id);else openBranches().delete(id);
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
    if(openBranches().has(task.id))openBranches().delete(task.id);else openBranches().add(task.id);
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
  const row=add(line,"div","columns job "+css);
  row.tabIndex=-1;
  row.onkeydown=event=>{
    if(event.target===row&&["Enter"," "].includes(event.key)){
      event.preventDefault();
      row.click();
    }
  };
  row.dataset.task=t.id;
  // Keep the paperclip and task title as separate keyboard and touch targets.
  const count=editing&&taskDocumentCounts.get(t.id);
  const clip=editing&&(count||allowFirstDocument);
  const name=add(row,clip?"span":"button","name");
  const flag=add(name,"span","clash","!");
  const contextLabel=add(name,"small","parentContext","Parent");
  contextLabel.hidden=true;
  const statusMark=add(name,"span","statusMark");
  if (milestone) add(name,"i","symbol");
  const title=add(name,clip?"button":"span","taskTitle");
  const opener=clip?title:name;
  opener.type="button";
  opener.setAttribute("aria-haspopup","dialog");
  if(clip)taskDocumentButton(name,t,count);
  function cell(parent,cls,field,enabled){
    if(!enabled)return add(parent,"span",cls);
    const trigger=button(parent,cls,"",event=>{
      event.stopPropagation();
      openAssignment(t,trigger,field);
    });
    return trigger;
  }
  const responsibility=add(row,"span","lead");
  const lead=cell(responsibility,"roleLabel","lead",editing);
  const owner=rolesOnly?null:cell(responsibility,"assigneeLabel","assignee",editing||hosted);
  const lane=add(row,"span","track");
  lane.append(grid.cloneNode(true));
  const mark=item=>add(lane,"i","mark "+item.kind+(singleDay(item)?" symbol":""));
  const children=summaries.get(t);
  const bar=children?null:mark(t);
  if(editing)bar.title=milestone?"Drag to move the date":"Drag to move · Pull either edge to resize";
  if (editing&&!milestone) {
    for (const edge of ["start","end"]) {
      const grip=add(bar,"i","grip");
      grip.dataset.edge=edge;
      grip.title=edge==="start"?"Drag to change start":"Drag to change finish";
    }
  }
  const when=add(lane,"span","when");
  const compactRange=add(row,"span","compactRange");
  const from=add(row,"span","listOnly fromCell");
  const to=add(row,"span","listOnly endCell");
  const badge=cell(add(row,"span","listOnly statusCell"),"badge","status",editing);
  const parts={row,name,opener,contextLabel,title,lane,bar,when,lead,flag,owner,from,to,badge,statusMark,compactRange};
  if(children){
    when.hidden=true;
    // Put points above spans. Each child uses the regular bar and clipping rules.
    parts.segments=[...children].sort((a,b)=>singleDay(a)-singleDay(b)).map(task=>{
      const bar=mark(task);
      bar.title=task.name+" · "+rangeLabel(task)+" · "+task.status;
      return {bar,task};
    });
  }
  rows.set(t.id,parts);
  updateRow(t);
  if(editing)enableDragging(t,parts);
  else{
    row.onclick=()=>showTask(t);
  }
}
function completionPercent(done,total){
  const percent=Math.round(100*done/total);
  if(percent===100&&done<total)return ">99";
  return percent===0&&done?"<1":percent;
}

function showCompletion(parent,done,total){
  const info=add(parent,"span","completion");
  if(!total){
    add(info,"small","sectionTotal","No tasks");
    return;
  }
  const percent=completionPercent(done,total)+"%";
  const bar=add(info,"progress");
  bar.max=total;
  bar.value=done;
  bar.setAttribute("aria-hidden","true");
  const count=add(info,"small","sectionTotal",done+"/"+total);
  add(count,"span","doneLabel"," done");
  if(done===total)add(count,"span","sectionCheck","✓").setAttribute("aria-hidden","true");
  add(info,"strong","completionPercent",percent);
}

function showScheduleProgress(){
  let done=0,total=0;
  for(const group of phaseRows.values()){
    done+=group.done;
    total+=group.total;
  }
  const summary=get("scheduleProgress");
  summary.replaceChildren();
  add(summary,"strong","",plan.type==="project"?"Project progress":"Schedule progress");
  showCompletion(summary,done,total);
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
  // Count the full section in the current schedule, including folded subtasks.
  const items=tasks.filter(t=>t.group===g.name);
  const counted=items.filter(t=>!summaries.has(t));
  const total=counted.length;
  const done=counted.filter(t=>t.status==="Done").length;
  phaseRows.set(g.name,{section,body,fold,done,total});
  foldSection(g.name,closedSections().has(g.name));
  fold.setAttribute("aria-controls",body.id);
  // Keep an explicit phase number, including zero, instead of adding a second one.
  if (!/^(?:phase\s+)?\d+\s*(?:[·:–—-]|$)/i.test(g.name))
    add(fold,"span","seq",String(index+1).padStart(2,"0"));
  add(fold,"span","sectionName",g.name);
  showCompletion(fold,done,total);
  fold.setAttribute("aria-description",done+" of "+total+" tasks complete");
  addChevron(fold);
  if(editing){
    const rename=button(heading,"phaseRename","Rename section "+g.name,()=>showSection(g.name));
    rename.title="Rename section";
    controlIcon(rename,"edit");
    add(rename,"span","","Rename");
    const create=button(heading,"phaseAdd","Add task to "+g.name,()=>showTask(null,"",g.name));
    create.title="Add task";
    controlIcon(create,"plus");
    add(create,"span","","+ Add task");
    create.setAttribute("aria-haspopup","dialog");
  }
  for(const root of items){
    if(root.parentId)continue;
    if(children.has(root.id))renderBranch(body,root,children.get(root.id));
    else renderTask(add(body,"div","taskLine"),root);
  }
  if(!total)add(body,"p","emptySection","No tasks yet. Choose + Add task to get started.");
}

function bindFilter(phases){
  const filter=get("filter");
  filter.replaceChildren();
  add(filter,"option","","All sections").value="all";
  phases.forEach((name,i)=>add(filter,"option","",name).value=String(i));
  filter.hidden=phases.length<2;
  get("workLabel").hidden=!!get("details")&&!filter.hidden;
  get("foldActions").hidden=filter.hidden&&!branches.size;
  if(!editing)filter.setAttribute("aria-label","Workstream");
  if(filter.hidden||!phaseRows.has(activePhase))activePhase="";
  filter.value=activePhase?String(phases.indexOf(activePhase)):"all";
  populateFilters();
  function apply(reset=false){
    filter.title=activePhase||filter.options[0].textContent;
    applyFilters(reset);
  }
  filter.onchange=()=>{
    const name=phases[filter.value];
    if(name)foldSection(name,false);
    activePhase=filter.hidden?"":name||"";
    apply(true);
  };
  apply();
}
