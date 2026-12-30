// A matching child keeps a dimmed parent for context. Filtered folds are
// independent so clearing a filter restores the user's original tree.
// The reviewed viewer maps approved roles only. Editors and portfolio adapters keep their own assignments.
const rolesOnly=typeof reviewedPlan==="function";
const workFilters={};
const filteredBranches=new Set();
const filteredSections=new Set();
const closedSections=()=>isFiltered()?filteredSections:folded;
const peopleFor=t=>(t.assignee||"").split(",").map(name=>name.trim()).filter(Boolean);
function resetWorkFilters(){
  workFilters.Assignee.value=workFilters.Role.value=workFilters.Status.value="";
  if(workFilters.sections)workFilters.sections.value="";
  if(workFilters.documents)workFilters.documents.value="";
  if(workFilters.dependency)workFilters.dependency.value="";
}
function taskFilters(tools){
  const group=add(tools,"div","taskFilters");
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Filter work items");
  add(group,"span","filterCaption","Filter");
  // Standalone schedule exports have no toolbar. Keep their selector on the axis.
  if(!get("details"))group.append(get("filter"));
  const search=add(group,"input","sectionSearch");
  search.type="search";
  search.placeholder="Find work";
  search.setAttribute("aria-label","Search sections or tasks");
  search.title="Search sections or tasks";
  search.setAttribute("aria-controls","rows");
  search.oninput=()=>applyFilters(true);
  workFilters.sections=search;
  if(editing){
    const find=search.cloneNode();
    find.className="quickSearch";
    find.placeholder="Search tasks";
    find.setAttribute("aria-label","Search tasks");
    find.oninput=()=>{search.value=find.value;applyFilters(true)};
    tools.append(find);
    workFilters.quick=find;
  }
  for(const key of ["Role","Assignee","Status"]){
    workFilters[key]=timeSelect(group,"Filter by "+key.toLowerCase(),[]);
    workFilters[key].setAttribute("aria-controls","rows");
    workFilters[key].onchange=()=>applyFilters(true);
  }
  if(editing){
    const menu=documentLinkFilter(group,"Filter by documents",[
      ["","All tasks"],["with","Has documents"],["without","No documents"]
    ]);
    menu.setAttribute("aria-controls","rows");
    menu.onchange=()=>applyFilters(true);
    workFilters.documents=menu;
  }
  workFilters.Assignee.hidden=rolesOnly;
  get("chart").classList.toggle("rolesOnly",rolesOnly);
  workFilters.clear=action(group,"Clear",()=>{
    resetWorkFilters();
    if(filterDates())workFilters.allDates();
    get("filter").value="all";
    get("filter").onchange();
  });
  workFilters.count=add(tools,"small","matchCount");
  workFilters.count.setAttribute("aria-live","polite");
}
// Keep a single instance of every control, including each host's permission
// and filter handlers, when rotating a phone or resizing a connected pane.
function scheduleOptions(tools,range){
  const sheet=add(tools,"dialog","scheduleSheet");
  sheet.setAttribute("aria-label","View options");
  sheet.addEventListener("click",event=>{
    if(event.target!==sheet)return;
    const box=sheet.getBoundingClientRect();
    if(event.clientY<box.top||event.clientX<box.left||event.clientX>box.right)sheet.close();
  });
  const heading=add(sheet,"div","sheetTitle");
  add(heading,"h2","","View options");
  action(heading,"Done",()=>sheet.close());
  if(editing){
    const chart=get("chart");
    const details=add(sheet,"label","phoneRowDetails");
    const check=add(details,"input");
    check.type="checkbox";
    check.setAttribute("aria-controls","rows");
    add(details,"span","","Show detailed rows");
    chart.classList.add("compactRows");
    check.onchange=()=>chart.classList.toggle("compactRows",!check.checked);
  }
  add(sheet,"h3","","Filters");
  const filters=add(sheet,"div","sheetFilters");
  const timeline=add(sheet,"div","sheetTimeline");
  add(timeline,"h3","",editing?"Date range":"Timeline");
  const trigger=viewAction(tools,"View options",()=>sheet.showModal(),"filters");
  trigger.id="viewOptions";
  tools.querySelector(".timeOptions").after(trigger);
  const slots=[tools.querySelector(".taskFilters"),get("foldActions"),
    tools.querySelector(".timeOptions"),tools.querySelector(".timeCustom")].map(control=>{
    const marker=document.createComment("schedule control");
    control.before(marker);
    return {marker,control,target:control.matches(".timeOptions,.timeCustom")?timeline:filters};
  });
  // Editors need extra room for document filters and creation actions.
  const compact=matchMedia(`screen and (max-width:${editing?1460:1240}px), screen and (any-pointer:coarse)`);
  const narrow=matchMedia("(max-width:680px)");
  const progress=get("scheduleProgress");
  // A custom interval needs two date fields. Open them in View options when the date controls are inline.
  range.addEventListener("change",()=>{
    if(range.value==="custom"&&compact.matches&&!narrow.matches){
      sheet.showModal();
      timeline.querySelector("input").focus();
    }
  });
  function arrange(){
    if(sheet.open)sheet.close();
    tools.classList.toggle("compactTools",compact.matches);
    if(editing||compact.matches&&!narrow.matches)trigger.before(progress);
    else get("chart").prepend(progress);
    for(const {marker,control,target} of slots){
      if(compact.matches&&(target===filters||narrow.matches||control.matches(".timeCustom")))target.append(control);
      else marker.after(control);
    }
    if(editing)placeWeekPicker();
  }
  compact.addEventListener("change",arrange);
  narrow.addEventListener("change",arrange);
  arrange();
}
function filterByPerson(name){
  resetWorkFilters();
  workFilters.Assignee.value=name;
  activePhase="";
  get("filter").value="all";
  selectSection(scheduleTab());
  applyFilters(true);
}
// A schedule role describes the work. Account permissions belong in Settings.
function taskRoles(t){
  if(t.lead)return [t.lead];
  // The older Cloud roster uses an account level for role. Only the scoped
  // team view supplies a job description.
  if(!hosted||!current.teamPermissions)return [];
  const roles=peopleFor(t).map(name=>plan.team.find(m=>m.name===name)?.role);
  return [...new Set(roles.filter(Boolean))];
}
function populateFilters(){
  function options(menu,all,choices){
    const selected=menu.value;
    menu.replaceChildren();
    add(menu,"option","",all).value="";
    for(const choice of choices)add(menu,"option","",choice).value=choice;
    if(choices.includes(selected))menu.value=selected;
  }
  const distinct=values=>[...new Set(values)].sort((a,b)=>a.localeCompare(b));
  const people=distinct(tasks.flatMap(peopleFor));
  const unassigned=workFilters.Assignee.value===" ";
  options(workFilters.Assignee,"All assignees",people);
  if(!rolesOnly&&tasks.some(t=>!peopleFor(t).length)){
    const empty=add(workFilters.Assignee,"option","","Unassigned");
    empty.value=" ";
    empty.selected=unassigned;
  }
  const roles=distinct(tasks.flatMap(taskRoles));
  options(workFilters.Role,"All roles",roles);
  workFilters.Role.hidden=!roles.length;
  options(workFilters.Status,"All statuses",statuses);
  const menu=workFilters.documents;
  if(menu){
    menu.parentElement.hidden=!taskDocumentsVisible();
    if(menu.parentElement.hidden)menu.value="";
  }
}
function filterDates(){
  return editing&&plan.type!=="role"&&timeView.mode&&timeView.mode!=="fit";
}
function isFiltered(){
  return !!(filterDates()||workFilters.sections?.value.trim()||workFilters.Assignee.value||workFilters.Role.value||workFilters.Status.value||workFilters.documents?.value||workFilters.dependency?.value);
}
function openBranches(){
  return isFiltered()?filteredBranches:expandedTasks;
}
function applyFilters(reset){
  const person=workFilters.Assignee.value,role=workFilters.Role.value,state=workFilters.Status.value;
  const documents=workFilters.documents?.value;
  if(workFilters.quick)workFilters.quick.value=workFilters.sections.value;
  const query=workFilters.sections?.value.trim().toLowerCase();
  const matching=new Set(),parents=new Set(),groups=new Set();
  let total=0;
  for(const t of tasks){
    if(summaries.has(t))continue;
    total++;
    if(filterDates()&&(t.end<timeChart.dataset.rangeStart||t.start>timeChart.dataset.rangeEnd))continue;
    if(activePhase&&t.group!==activePhase)continue;
    if(query&&![t.group,t.name].some(value=>value?.toLowerCase().includes(query)))continue;
    const people=peopleFor(t);
    if(person===" "&&people.length)continue;
    if(person.trim()&&!people.includes(person))continue;
    if(role&&!taskRoles(t).includes(role))continue;
    if(state&&state!==t.status)continue;
    if(documents&&taskDocumentCounts.has(t.id)!==(documents==="with"))continue;
    if(workFilters.dependency?.value&&!workFilters.matchesDependency(t,workFilters.dependency.value))continue;
    matching.add(t.id);
    groups.add(t.group);
    if(t.parentId)parents.add(t.parentId);
  }
  if(reset){
    filteredBranches.clear();
    filteredSections.clear();
  }
  for(const [id,{row,contextLabel,segments}] of rows){
    if(segments)for(const {task,bar} of segments)bar.style.display=matching.has(task.id)?"":"none";
    const context=!segments&&parents.has(id)&&!matching.has(id);
    row.parentElement.hidden=!matching.has(id)&&!parents.has(id);
    row.parentElement.classList.toggle("contextOnly",context);
    contextLabel.hidden=!context;
    const branch=branches.get(id);
    if(branch){
      branch.control.hidden=isFiltered()&&!parents.has(id);
      if(isFiltered()&&parents.has(id)&&(reset||context))filteredBranches.add(id);
    }
  }
  for(const [name,{section}] of phaseRows){
    section.hidden=isFiltered()?!groups.has(name):!!activePhase&&name!==activePhase;
    foldSection(name,closedSections().has(name));
  }
  workFilters.clear.hidden=!isFiltered()&&!activePhase;
  workFilters.count.textContent=matching.size+" of "+total+" work items";
  get("chart").classList.toggle("filtered",isFiltered());
  get("noMatches").hidden=!isFiltered()||matching.size>0;
  syncFolds();
  if(editing){
    workFilters.total=total;
    workFilters.matches=matching;
    if(section==="list")drawTaskLayout();
    if(section==="calendar")drawWorkCalendar();
  }
  if(reset)get("chart").scrollTop=0;
}
