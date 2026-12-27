// A matching child keeps a dimmed parent for context. Filtered folds are
// independent so clearing a filter restores the user's original tree.
// The reviewed viewer maps approved roles only. Editors and portfolio adapters keep their own assignments.
const rolesOnly=typeof reviewedPlan==="function";
const workFilters={};
const filteredBranches=new Set();
const filteredSections=new Set();
const closedSections=()=>isFiltered()?filteredSections:folded;
const peopleFor=t=>(t.assignee||"").split(",").map(name=>name.trim()).filter(Boolean);
function taskFilters(tools){
  const group=add(tools,"div","taskFilters");
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Filter work items");
  add(group,"span","filterCaption","Filter");
  // Standalone schedule exports have no toolbar. Keep their selector on the axis.
  if(!get("details"))group.append(get("filter"));
  for(const key of ["Role","Assignee","Status"]){
    workFilters[key]=timeSelect(group,"Filter by "+key.toLowerCase(),[]);
    workFilters[key].setAttribute("aria-controls","rows");
    workFilters[key].onchange=()=>applyFilters(true);
  }
  workFilters.Assignee.hidden=rolesOnly;
  get("chart").classList.toggle("rolesOnly",rolesOnly);
  workFilters.clear=action(group,"Clear",()=>{
    workFilters.Assignee.value=workFilters.Role.value=workFilters.Status.value="";
    if(workFilters.dependency)workFilters.dependency.value="";
    get("filter").value="all";
    get("filter").onchange();
  });
  workFilters.count=add(tools,"small","matchCount");
  workFilters.count.setAttribute("aria-live","polite");
}
// Keep a single instance of every control, including each host's permission
// and filter handlers, when rotating a phone or resizing a connected pane.
function scheduleOptions(tools){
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
  add(sheet,"h3","","Filters");
  const filters=add(sheet,"div","sheetFilters");
  const timeline=add(sheet,"div","sheetTimeline");
  add(timeline,"h3","","Timeline");
  const trigger=viewAction(tools,"View options",()=>sheet.showModal(),"filters");
  trigger.id="viewOptions";
  tools.querySelector(".timeOptions").after(trigger);
  const slots=[tools.querySelector(".taskFilters"),get("foldActions"),
    tools.querySelector(".timeOptions"),tools.querySelector(".timeCustom")].map(control=>{
    const marker=document.createComment("schedule control");
    control.before(marker);
    return {marker,control,target:control.matches(".timeOptions,.timeCustom")?timeline:filters};
  });
  // A tablet has room for the date range but not a second set of inline
  // filters. Keep the same controls and selections when rotating or resizing.
  const compact=matchMedia("(max-width:680px), (any-pointer:coarse)");
  const narrow=matchMedia("(max-width:759px)");
  function arrange(){
    if(sheet.open)sheet.close();
    tools.classList.toggle("compactTools",compact.matches);
    timeline.hidden=!narrow.matches;
    for(const {marker,control,target} of slots){
      if(compact.matches&&(target===filters||narrow.matches))target.append(control);
      else marker.after(control);
    }
    if(editing)placeWeekPicker();
  }
  compact.addEventListener("change",arrange);
  narrow.addEventListener("change",arrange);
  arrange();
}
function filterByPerson(name){
  workFilters.Assignee.value=name;
  workFilters.Role.value=workFilters.Status.value="";
  activePhase="";
  get("filter").value="all";
  selectSection(viewKeys().includes("list")?"list":"gantt");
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
}
function isFiltered(){
  return !!(workFilters.Assignee.value||workFilters.Role.value||workFilters.Status.value||workFilters.dependency?.value);
}
function openBranches(){
  return isFiltered()?filteredBranches:expandedTasks;
}
function applyFilters(reset){
  const person=workFilters.Assignee.value,role=workFilters.Role.value,state=workFilters.Status.value;
  const matching=new Set(),parents=new Set(),groups=new Set();
  let total=0;
  for(const t of tasks){
    if(summaries.has(t))continue;
    total++;
    if(activePhase&&t.group!==activePhase)continue;
    const people=peopleFor(t);
    if(person===" "&&people.length)continue;
    if(person.trim()&&!people.includes(person))continue;
    if(role&&!taskRoles(t).includes(role))continue;
    if(state&&state!==t.status)continue;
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
  if(reset)get("chart").scrollTop=0;
}
