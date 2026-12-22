// A matching child keeps a dimmed parent for context. Filtered folds are
// independent so clearing a filter restores the user's original tree.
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
  for(const key of ["Role","Assignee","Status"]){
    workFilters[key]=timeSelect(group,"Filter by "+key.toLowerCase(),[]);
    workFilters[key].setAttribute("aria-controls","rows");
    workFilters[key].onchange=()=>applyFilters(true);
  }
  workFilters.clear=action(group,"Clear",()=>{
    workFilters.Assignee.value=workFilters.Role.value=workFilters.Status.value="";
    get("filter").value="all";
    get("filter").onchange();
  });
  workFilters.count=add(tools,"small","matchCount");
  workFilters.count.setAttribute("aria-live","polite");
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
  if(tasks.some(t=>!peopleFor(t).length)){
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
  return !!(workFilters.Assignee.value||workFilters.Role.value||workFilters.Status.value);
}
function openBranches(){
  return isFiltered()?filteredBranches:expandedTasks;
}
function applyFilters(reset){
  const person=workFilters.Assignee.value,role=workFilters.Role.value,state=workFilters.Status.value;
  const matching=new Set(),parents=new Set(),groups=new Set();
  for(const t of tasks){
    if(activePhase&&t.group!==activePhase)continue;
    const people=peopleFor(t);
    if(person===" "&&people.length)continue;
    if(person.trim()&&!people.includes(person))continue;
    if(role&&!taskRoles(t).includes(role))continue;
    if(state&&state!==t.status)continue;
    matching.add(t.id);
    groups.add(t.group);
    if(t.parentId)parents.add(t.parentId);
  }
  if(reset){
    filteredBranches.clear();
    filteredSections.clear();
  }
  for(const [id,{row,contextLabel}] of rows){
    const context=parents.has(id)&&!matching.has(id);
    row.parentElement.hidden=!matching.has(id)&&!context;
    row.parentElement.classList.toggle("contextOnly",context);
    contextLabel.hidden=!context;
    const branch=branches.get(id);
    if(branch){
      branch.control.hidden=isFiltered()&&!parents.has(id);
      if(parents.has(id)&&(reset||context))filteredBranches.add(id);
    }
  }
  for(const [name,{section}] of phaseRows){
    section.hidden=isFiltered()?!groups.has(name):!!activePhase&&name!==activePhase;
    foldSection(name,closedSections().has(name));
  }
  workFilters.clear.hidden=!isFiltered()&&!activePhase;
  workFilters.count.textContent=matching.size+" of "+tasks.length+" work items";
  get("chart").classList.toggle("filtered",isFiltered());
  get("noMatches").hidden=!isFiltered()||matching.size>0;
  syncFolds();
  if(reset)get("chart").scrollTop=0;
}
