// A read-only data adapter. Projects and the portfolio share renderSchedule,
// including its calendar, row layout, filters, expansion and time controls.
const {branding,projects,links}=portfolioData;
const modes=["Workstreams","All tasks","Milestones"];
const tabs=get("workspaceTabs");
let snapshot=JSON.stringify(projects);
function portfolioDates(){
  const [begin,finish]=fitSchedule(projects.flatMap(project=>project.rows));
  return {month:iso(Math.min(begin,Date.UTC(2099,11,1))).slice(0,7),endDate:iso(finish)};
}
const sections=[];
for(const project of projects){
  let name=project.name;
  if(projects.some(other=>other!==project&&other.name===name))name+=" · "+project.slug;
  while(sections.includes(name))name+=" · "+project.slug;
  sections.push(name);
}
plan={type:"project",name:"Portfolio Gantt",...portfolioDates(),branding,sections,team:[],tasks:[]};

let dependencies=dependencyGraph(projects);

function workstream(id,name,items){
  const states=items.map(item=>item.status);
  const status=states.includes("Blocked")?"Blocked":states.every(state=>state==="Done")?"Done":
    states.every(state=>state==="Planned")?"Planned":"In progress";
  const end=items.reduce((last,item)=>item.end>last?item.end:last,"");
  const summary={id,name,kind:"work",lead:name,group:items[0].group,status,
    start:items[0].start,end,assignee:"",needs:null};
  for(const item of items)item.parentId=id;
  summaries.set(summary,items);
  return summary;
}

function projectTasks(project,index,mode){
  const list=[];
  // Stable edges live outside the display IDs and the visible task list.
  const items=project.rows.map((item,i)=>({...item,id:"p"+index+"t"+i,group:sections[index],
    lead:item.group,assignee:"",needs:null,dependency:dependencies[index][i]}))
    .sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end));
  if(mode==="Milestones")return items.filter(item=>item.kind==="decision");
  if(mode==="All tasks")return items;
  for(const [i,name] of project.groups.entries()){
    const members=items.filter(item=>item.lead===name);
    if(members.length)list.push(workstream("p"+index+"s"+i,name,members),...members);
  }
  return list;
}

function projectLink(parent,index){
  const link=add(parent,"a","openProject","Open Gantt");
  link.href=projectPath(projects[index])+"#gantt";
  link.setAttribute("aria-label","Open "+sections[index]+" Gantt");
  if(parent.classList.contains("editActions"))link.classList.add("primary");
}

function showTask(t,parent){
  const index=sections.indexOf(t.group);
  const children=summaries.get(t);
  showPanel(t.group,children?"Workstream details":"Work item details",
    get("period").textContent+" · View only",palette[index%palette.length][0],t.id);
  const area=add(content,"dl","editor taskEditor");
  function field(label,type,value,{wide,choices}={}){
    const wrap=drawerField(area,label,wide,true);
    const display=add(wrap,"dd");
    if(type==="date")add(display,"time","",shortDate(value)).dateTime=value;
    else display.textContent=choices?.get(value)??value;
  }
  if(children){
    field("Workstream","text",t.name,{wide:true});
    field("Progress","text",children.filter(item=>item.status==="Done").length+" of "+children.length+" done");
    field("Status","text",t.status);
  }else{
    taskIdentityFields(field,t);
    field("Workstream","text",t.lead);
  }
  taskDateFields(field,t);
  if(!children){
    field("Status","text",t.status,{wide:true});
    dependencyDetails(content,t.dependency);
  }
  if(children){
    const list=add(content,"section","workstreamItems");
    add(list,"h3","","Work items ("+children.length+")");
    for(const item of children){
      const link=action(list,item.name,()=>showTask(item,t),"workLink");
      add(link,"small","",[rangeLabel(item),item.status,...item.dependency.holds].join(" · "));
    }
  }
  const actions=drawerActions(content,"Close");
  if(parent)action(actions,"Back to workstream",()=>showTask(parent),"textAction");
  projectLink(actions,index);
}

function scheduleLabels(grouped){
  const filter=get("filter");
  filter.setAttribute("aria-label","Filter by project");
  filter.options[0].textContent="All projects";
  filter.title=activePhase||"All projects";
  workFilters.Assignee.hidden=true;
  dependencyFilters();
  workFilters.Role.options[0].textContent="All workstreams";
  workFilters.Role.setAttribute("aria-label","Filter by workstream");
  document.querySelector(".axislead").firstElementChild.textContent=grouped?"Dates":"Workstream";
  document.querySelector(".axislead").lastElementChild.textContent="Status";
  for(const t of tasks){
    const {owner,lead,name}=rows.get(t.id);
    if(grouped)lead.textContent=lead.title=rangeLabel(t);
    owner.textContent=owner.title=t.status;
    owner.classList.remove("muted");
    name.setAttribute("aria-label",[t.name,grouped?"":t.lead,rangeLabel(t),t.status,dependencyLabel(t),"view details"].filter(Boolean).join(", "));
  }
}

function chooseMode(mode){
  plan.tasks=projects.flatMap((project,i)=>projectTasks(project,i,mode));
  renderSchedule();
  scheduleLabels(mode==="Workstreams");
  if(isFiltered())applyFilters(true);
  for(const [i,name] of sections.entries()){
    const {section,body,total}=phaseRows.get(name);
    projectLink(section.querySelector(".phaseHeading"),i);
    if(!total)body.querySelector(".emptySection").textContent=mode==="Milestones"?"No milestones":"No scheduled work";
  }
  for(const button of tabs.querySelectorAll("[aria-controls=chart]"))button.setAttribute("aria-pressed",String(button.textContent===mode));
  get("chart").scrollTop=0;
  revealSelectedTab();
  refreshViewport();
}

tabs.replaceChildren();
tabs.hidden=false;
tabs.setAttribute("aria-label","Portfolio view");
for(const mode of modes)action(tabs,mode,()=>chooseMode(mode),"").setAttribute("aria-controls","chart");
const note=get("storageNote");
if(links&&!links.sample&&!links.local){
  const home=add(add(document.querySelector("header"),"div","actions"),"a","portfolioHome",links.label);
  home.id="onlineAction";
  home.href=links.home;
}
note.append((links?.sample?"Sample data":links?.local?"Local portfolio":"Owner only")+" · "+projects.length+(links?.sample?" plans":" projects"));
function portfolioProgress(){
  const all=dependencies.flat();
  const held=all.filter(item=>item.holds.size||item.row.status==="Blocked").length;
  const handoffs=all.flatMap(item=>item.inputs.filter(input=>input.sameDay));
  const open=handoffs.filter(input=>input.open).length;
  const summary=[all.length+" items",all.filter(t=>t.row.status==="Done").length+" done"];
  if(held)summary.push(held+" on hold");
  if(handoffs.length)summary.push(open+" open same-day handoff"+(open===1?"":"s"));
  get("progress").textContent=summary.join(" · ");
}
portfolioProgress();
get("hint").textContent="Select a work item for details.";
chooseMode(modes[0]);
if(links?.portfolio==="/workspace/portfolio")setExpansion(false);
const fitButton=document.querySelector(".fitTime");
fitButton.textContent="Fit portfolio";
fitButton.setAttribute("aria-label",fitButton.textContent);
document.querySelector('.timeOptions option[value="fit"]').textContent=fitButton.textContent;
projectMenu(projects,{gantt:()=>true,canLeave:()=>true,links});
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});

// Re-check membership and both ends through the same owner-only route. Never
// retain a stale drawer, cached schedule or project picker on access loss.
function followPortfolio(){
  let turn=0,stopped=false;
  function clear(){
    stopped=true;
    if(panel.open)panel.close();
    document.body.replaceChildren();
    add(document.body,"p","screen","Portfolio unavailable. Reload to check access.");
  }
  async function check(){
    if(stopped||document.hidden)return;
    const current=++turn;
    try{
      const response=await fetch(location.pathname,{cache:"no-store",redirect:"error",
        headers:{Accept:"application/json"},signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw Error("Unavailable");
      const next=(await response.json()).projects;
      if(current!==turn)return;
      const latest=JSON.stringify(next);
      const now=new Date();
      if(next.length!==projects.length||next.some(({slug,name,path},i)=>
          slug!==projects[i].slug||name!==projects[i].name||path!==projects[i].path)||
          now.toDateString()!==today.toDateString()){
        clear();
        location.reload();
        return;
      }
      if(latest===snapshot)return;
      if(panel.open)panel.close();
      get("schedule-data")?.remove();
      snapshot=latest;
      projects.splice(0,projects.length,...next);
      Object.assign(plan,portfolioDates());
      dependencies=dependencyGraph(projects);
      const mode=tabs.querySelector('[aria-controls=chart][aria-pressed=true]').textContent;
      portfolioProgress();
      chooseMode(mode);
    }catch{if(current===turn)clear()}
  }
  document.addEventListener("visibilitychange",check);
  setInterval(check,40000);
}
if(!links?.sample&&location.protocol!=="file:")followPortfolio();
