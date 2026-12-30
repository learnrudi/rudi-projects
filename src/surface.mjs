"use strict";
const get = id => document.getElementById(id);
const panel = get("panel");
const content = get("content");
function add(parent, type, cls, value) {
  const element = document.createElement(type);
  if (cls) element.className = cls;
  if (value != null) element.textContent = value;
  parent.append(element);
  return element;
}
function button(parent, cls, name, action) {
  const element = add(parent,"button",cls);
  element.type = "button";
  element.setAttribute("aria-label", name);
  element.addEventListener("click", action);
  return element;
}
const today=new Date();
const todayISO=iso(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()));
const palette=[
  "var(--deep-teal)", "#3976D2", "#8254CC", "#BF477C", "#D96B24", "#5F8C36", "var(--teal)"
].map(tone=>[tone, `color-mix(in srgb, ${tone} 14%, var(--paper))`]);
let plan;
// Shared and portable editors render the same validated workspace identity.
const defaultLogo=document.getElementById("companyLogo").getAttribute("src");
const presetBrand=JSON.parse(document.getElementById("workspaceBrand").textContent);
const activeBrand=()=>plan.branding??presetBrand;
const textOn=color=>contrast(color,"#ffffff")>=4.5?"#ffffff":"#000000";

function paintBrand(){
  const brand=activeBrand();
  const root=document.documentElement;
  root.classList.toggle("branded",!!brand);
  const logo=get("companyLogo");
  logo.src=brand?.logo||defaultLogo;
  logo.alt=brand?.name||"RUDI";
  logo.hidden=!!brand && !brand.logo;
  get("brandName").hidden=!logo.hidden;
  get("brandName").textContent=brand?.name??"";
  get("powered").hidden=!brand;
  for(const [key,value] of Object.entries({
    header:brand?.header,foreground:brand?.foreground,accent:brand?.accent,
    button:brand?textOn(brand.accent):null,
    link:brand&&contrast(brand.accent,"#ffffff")>=4.5?brand.accent:null
  }))root.style.setProperty("--brand-"+key,value??"");
}

// Rows are registered in render order, including children directly below their parent.
// Folds, filters and the current Operation week have already been applied here.
let returnTask,taskReview;
function visibleTaskIds(){
  if(workLayoutsEnabled&&boardVisible())return [...boardRoot.querySelectorAll(".boardTitle")].map(button=>button.dataset.task);
  if(workLayoutsEnabled&&section==="calendar")return calendarReviewIds();
  return [...rows].filter(([,parts])=>!parts.row.closest("[hidden]")).map(([id])=>id);
}
function leaveTask(navigating=false){
  if(!taskReview)return true;
  if(navigating&&taskReview.busy())return false;
  return !taskReview.dirty()||confirm(taskReview.message??"Discard unsaved changes to this task, including comments and attachments?");
}
function reviewTask(task,{dirty=()=>false,busy=()=>false}={}){
  taskReview={dirty,busy};
  if(!isScheduleTab(section)||get("schedule").hidden)return;
  if(workLayoutsEnabled&&section==="calendar")calendarBackAction(task);
  const ids=visibleTaskIds(),index=ids.indexOf(task.id);
  if(index<0)return;
  const header=get("eyebrow");
  header.replaceChildren();
  const nav=add(header,"span","taskSteps");
  nav.setAttribute("role","group");
  nav.setAttribute("aria-label","Review tasks");
  function step(offset,label,key){
    const id=ids[index+offset];
    const control=button(nav,"taskStep",label+" task",()=>{
      if(!panel.open||!control.isConnected||!id||!leaveTask(true))return;
      const next=(workLayoutsEnabled&&section==="calendar"?calendarWork():tasks).find(item=>item.id===id);
      if(!next||!visibleTaskIds().includes(id))return;
      returnTask=id;
      if(!workLayoutsEnabled||section!=="calendar"&&!boardVisible())rows.get(id)?.row.scrollIntoView({block:"nearest",inline:"nearest"});
      showTask(next);
      const target=panel.querySelector('.taskStep[aria-keyshortcuts="'+key+'"]:enabled');
      (target??panel.querySelector(".taskStep:enabled")??get("closeDetails")).focus({preventScroll:true});
    });
    control.disabled=!id;
    control.title=label+" task ("+(offset<0?"↑":"↓")+")";
    control.setAttribute("aria-keyshortcuts",key);
    addChevron(control);
    add(control,"span","",label);
    return control;
  }
  const previous=step(-1,"Previous","ArrowUp");
  const position=add(nav,"span","taskPosition",(index+1)+" of "+ids.length);
  position.setAttribute("role","status");
  position.setAttribute("aria-label",position.textContent+" · "+task.name);
  const next=step(1,"Next","ArrowDown");
  taskReview.steps={ArrowUp:previous,ArrowDown:next};
}
panel.addEventListener("keydown",event=>{
  if(event.defaultPrevented||event.isComposing||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||
    event.target.closest("input,textarea,select,:read-write,[role=combobox],[role=textbox]"))return;
  if(event.key!=="ArrowUp"&&event.key!=="ArrowDown")return;
  const control=taskReview?.steps?.[event.key];
  if(!control)return;
  event.preventDefault();
  if(!control.disabled)control.click();
});
panel.addEventListener("cancel",event=>{if(!leaveTask())event.preventDefault()});
panel.addEventListener("close",()=>{
  if(panel.open)return;
  taskReview=null;
  if(workLayoutsEnabled&&calendarDayView)closeCalendarDay(returnTask);
  else if(returnTask&&workLayoutsEnabled&&section==="calendar")focusCalendarItem(returnTask);
  else if(returnTask&&workLayoutsEnabled&&boardVisible())focusCard(returnTask);
  else if(returnTask){
    const row=rows.get(returnTask)?.row;
    const target=row&&!row.closest("[hidden]")?row:get(section+"Tab");
    target?.focus({preventScroll:true});
  }
  returnTask=null;
});
function showPanel(section,title,sub,tone,taskId=null) {
  taskReview=null;
  panel.classList.remove("taskReview");
  const member=editing&&memberView;
  panel.classList.toggle("memberDrawer",!!member);
  panel.classList.toggle("taskDrawer",taskId!==null||!!member);
  if(!panel.open)returnTask=get("schedule").hidden?null:taskId;
  panel.style.setProperty("--tone",tone);
  get("eyebrow").textContent = section;
  get("detail-title").textContent = title;
  content.replaceChildren();
  add(content,"div","subhead",sub);
  if(member)presentMemberPanel();
  else if(!panel.open)panel.showModal();
  panel.scrollTop = 0;
  get("closeDetails").focus({preventScroll:true});
}

function action(parent,label,fn,cls="textAction"){
  const control=button(parent,cls,label,fn);
  control.textContent=label;
  return control;
}
function renderSchedule() {
  paintBrand();
  tasks=plan.tasks;
  if(editing){
    tasks=editorWindow().tasks;
    indexTaskDocuments();
  }
  rows.clear();
  branches.clear();
  phaseRows.clear();
  get("rows").replaceChildren();
  grid=cloudGrid();
  const pristine=pristinePlan();
  get("title").textContent=pristine?"Workspace":plan.name;
  get("projectSettings").title=editing&&!previewSession?plan.name+" · Edit "+initiativeName(plan.type)+" brief and dates":plan.name;
  document.title=pristine?"RUDI Workspace":plan.name+" · RUDI Workspace";
  const phases=sectionNames(plan);
  get("chart").style.setProperty("--phases",phases.length);
  get("chart").style.setProperty("--count",Math.max(tasks.length,1));
  const children=new Map();
  for(const t of tasks)if(t.parentId){
    if(!children.has(t.parentId))children.set(t.parentId,[]);
    children.get(t.parentId).push(t);
  }
  phases.forEach((name,i)=>{
    const [ink,tint]=palette[i%palette.length];
    renderGroup({name,ink,tint},i,children);
  });
  showScheduleProgress();
  bindFilter(phases);
  return {pristine,phases};
}
function render() {
  const {pristine,phases}=renderSchedule();
  if(editing)renderEditorControls(pristine,phases);
  else get("progress").textContent=plan.caveat;
  if(editing)arrangeTabs();
  const allowed=viewKeys();
  if(allowed.includes("overview"))drawOverview();
  if(allowed.includes("team"))drawTeam();
  // Restore only a tab from this history entry, after rechecking today's permissions.
  if(firstRender){
    firstRender=false;
    const saved=history.state?.workforceTab;
    const linked=location.hash==="#tasks"?"list":location.hash.slice(1);
    if(workLayoutsEnabled&&linked==="board"&&allowed.includes("list")&&workViews().includes("board")){
      section="list";
      taskLayout="board";
    }else if(location.hash.startsWith("#task-")&&location.hash!=="#task-manager"&&allowed.some(isScheduleTab))
      section=scheduleTab();
    else if(allowed.includes(linked)){
      section=linked;
      if(workLayoutsEnabled&&section==="list"&&workViews().includes("list"))taskLayout="list";
    }else if(allowed.includes(saved)){
      section=saved;
      const layout=history.state.taskLayout;
      if(workLayoutsEnabled&&section==="list"&&["list","board"].includes(layout)&&workViews().includes(layout))taskLayout=layout;
    }
  }
  selectSection(section,true);
}
get("workspaceTabs").addEventListener("scroll",event=>tabEdges(event.currentTarget),{passive:true});
new ResizeObserver(revealSelectedTab).observe(get("workspaceTabs"));
for(const tab of get("workspaceTabs").querySelectorAll('button[id$="Tab"]'))tab.onclick=()=>selectSection(tab.id.slice(0,-3));
get("closeDetails").onclick=()=>{if(leaveTask())panel.close()};
panel.addEventListener("click",event=>{
  if (event.target !== panel) return;
  const r = panel.getBoundingClientRect();
  if ((event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)&&leaveTask()) panel.close();
});

let section="overview",ganttScroll=0,firstRender=true;
const pristinePlan=()=>editing&&!previewSession&&plan.name==="Untitled project"&&!plan.tasks.length&&!plan.sections?.length&&!plan.team.length&&!plan.links?.length&&!plan.objective;
function selectSection(name,rendering=false){
  const allowed=viewKeys();
  const details=get("details");
  if(details?.getAttribute("aria-expanded")==="true"){
    details.setAttribute("aria-expanded","false");
    get("overview").replaceChildren();
  }
  if(!allowed.includes(name))name=allowed[0];
  const switching=section!==name;
  const chart=get("chart");
  const y=chart.scrollTop;
  // Keep a visible task anchored even when wrapped text changes its row height.
  let anchor,top;
  if(switching&&y&&name!=="calendar"&&section!=="calendar"&&isScheduleTab(name)&&!get("schedule").hidden){
    const edge=chart.querySelector(".sticky").getBoundingClientRect().bottom;
    for(const {row} of rows.values()){
      const box=row.getBoundingClientRect();
      if(box.bottom>edge){
        anchor=row;
        top=box.top;
        break;
      }
    }
  }
  if(section==="gantt"&&switching)ganttScroll=chart.scrollLeft;
  section=name;
  const start=pristinePlan();
  if(!start&&name&&(!editing||!previewSession||previewSession.hosted)){
    const clearLink=!rendering&&location.hash;
    const layout=workLayoutsEnabled&&name==="list"&&(editing||workViews().includes("board"))?taskLayout:undefined;
    if(clearLink||history.state?.workforceTab!==name||history.state?.taskLayout!==layout){
      // Keep separate browser tabs independent and never persist a plan or access decision.
      try{
        const state={...history.state,workforceTab:name};
        if(layout)state.taskLayout=layout;
        else delete state.taskLayout;
        history.replaceState(state,"",clearLink?location.href.split("#")[0]:undefined);
      }catch{ /* Sandboxed embeds can disable history changes. Navigation still works. */ }
    }
  }
  get("workspaceTabs").hidden=start;

  get("overview").hidden=start||name!=="overview";
  get("team").hidden=start||name!=="team";
  get("schedule").hidden=!start&&!isScheduleTab(name);
  for(const tab of get("workspaceTabs").querySelectorAll('button[id$="Tab"]')){
    const key=tab.id.slice(0,-3);
    tab.hidden=!allowed.includes(key);
    tab.setAttribute("aria-pressed",String(key===name));
  }
  const records=get("records");
  stopLibrary();
  records.hidden=start||["overview","team"].includes(name)||isScheduleTab(name);
  if(!records.hidden){
    records.setAttribute("aria-label",get(name+"Tab").textContent);
    if(switching&&name==="library")libraryState.expandedFolders.clear();
    recordView(name);
    if(switching)records.scrollTop=0;
  }
  const scheduleActive=!start&&isScheduleTab(name);
  if(scheduleActive)setView(name!=="gantt");
  if(workLayoutsEnabled){
    drawTaskLayout();
    drawWorkCalendar();
  }
  if(scheduleActive){
    if(editing){
      if(name==="calendar")chart.querySelector(".requestWork")?.remove();
      else scheduleRunWork(chart,name==="list");
    }
    if(switching){
      chart.scrollTop=name==="calendar"||workLayoutsEnabled&&boardVisible()?0:anchor?chart.scrollTop+anchor.getBoundingClientRect().top-top:y;
      if(name==="gantt")chart.scrollLeft=ganttScroll;
    }
    refreshViewport();
  }
  if(editing&&switching&&name==="overview")refreshRunWork();
  if(editing)editorControls(start);
  get("period").hidden=start;
  if(!start)revealSelectedTab();
}
const isScheduleTab=key=>key==="gantt"||key==="list"||workLayoutsEnabled&&key==="calendar";
const showsSchedule=()=>viewKeys().some(isScheduleTab);
function scheduleTab(preferGantt=false){
  const allowed=viewKeys();
  return (preferGantt?["gantt","list","calendar"]:["list","gantt","calendar"]).find(key=>allowed.includes(key));
}
function memberProgress(parent,items){
  if(!showsSchedule())return;
  const done=items.filter(t=>t.status==="Done").length;
  const blocked=items.filter(t=>t.status==="Blocked").length;
  const box=add(parent,"span","memberLoad");
  const label=add(box,"small","loadLabel",items.length?done+" / "+items.length:"No tasks");
  if(items.length)add(label,"span","loadUnit"," done");
  if(blocked){
    const detail=add(label,"span","loadDetail",blocked+" blocked");
    detail.title=blocked+" blocked";
  }
  if(!items.length)return;
  const meter=add(box,"progress");
  meter.max=items.length;
  meter.value=done;
  meter.setAttribute("aria-label","Completed assignments");
}
// Build the roster strictly from the active plan and its existing access checks.
function drawTeam(){
  const root=get("team");
  root.replaceChildren();
  const controls=viewHeading(root,"Team");
  if(editing&&tabLevel("team")==="edit"){
    if(viewerPermissions)viewAction(controls,"Manage access",()=>viewerPermissions(),"settings","Access");
    if(onlinePlan)viewAction(controls,"Invite team",inviteTeam,"link","Invite");
    viewAction(controls,"Add person",()=>showMember(null,"human"),"plus","Person");
    viewAction(controls,"Add AI teammate",()=>showMember(null,"agent"),"plus","AI teammate");
  }
  const members=new Map(plan.team.map(m=>[m.name,m]));
  if(editing)for(const task of tasks)for(const name of task.assignee.split(",").map(v=>v.trim()))
    if(name&&!members.has(name))members.set(name,{name,type:"unlinked"});
  function profile(cell,member,row){
    const trigger=button(cell,"memberHeading",member.name,()=>openMember(member,trigger));
    trigger.setAttribute("aria-haspopup","dialog");
    trigger.setAttribute("aria-controls","panel");
    add(trigger,"b","memberName",member.name);
    row.onclick=event=>{
      if(!trigger.contains(event.target)&&!window.getSelection()?.toString())trigger.click();
    };
  }
  function permissions(cell,member){
    if(member.type==="human")add(cell,"span","fieldValue",accessLabel(member));
  }
  function progress(cell,member){
    memberProgress(cell,memberTasks(editing?scopedPlan:plan,member.name));
  }
  teamTable(root,[...members.values()],{
    profile:editing&&profile,permissions:editing&&permissions,
    progress:(editing||hosted)&&showsSchedule()&&progress
  });
}
function drawOverview(){
  const root=get("overview");
  if((editing||plan.type==="project")&&typeof drawProjectOverview==="function")return drawProjectOverview(root);
  root.replaceChildren();
  const controls=viewHeading(root,initiativeTitle(plan.type??"project")+" brief");
  const hero=add(root,"div","hero");
  const intro=add(hero,"div");
  if(!hosted&&plan.type!=="role"){
    const [start,end]=bounds(plan);
    const dates=add(intro,"div","briefDates");
    for(const value of [start,end]){
      if(dates.children.length)dates.append(" – ");
      add(dates,"time","",shortDate(value)).dateTime=value;
    }
  }
  if(hosted)add(intro,"div","briefDates mobileDates",get("period").textContent);
  if(plan.objective)add(intro,"p","",plan.objective).id="objective";
  if(editing&&tabLevel("overview")==="edit")viewAction(controls,"Edit brief",()=>showProject(),"edit");
  if(editing&&!previewSession)viewAction(controls,"Task Manager",openManager,"manager");
  if(editing&&!previewSession)viewAction(controls,"Customize tabs",customizeTabs,"tabs");
  const progress=add(hero,"div");
  const done=tasks.filter(t=>t.status==="Done").length;
  add(progress,"h2","completion",done+" of "+tasks.length+" tasks complete");
  const bar=add(progress,"progress");
  bar.max=Math.max(tasks.length,1);bar.value=done;bar.setAttribute("aria-label","Completed tasks");
  // A reviewed page carries its own suggestion when the usual one is on hold.
  const next=plan.next===undefined?nextOpenTask(tasks,plan.tasks,editing?onHold:undefined):tasks.find(t=>t.id===plan.next);
  if(next)action(progress,"Next · "+next.name+" →",()=>showTask(next));
  else if(tasks.length>done)add(progress,"p","","Check blocked tasks and dependencies.");
  if(tasks.length){
    const total=status=>tasks.filter(t=>t.status===status).length;
    metricStrip(root,statuses.map(status=>[status,total(status)]));
  }else progress.hidden=true;
  const body=add(root,"div","brief");
  const details=add(body,"div");
  if(plan.strategy||editing)add(details,"h3","",plan.type==="campaign"?"Audience and approach":"Scope and approach");
  if(plan.strategy||editing)add(details,"p","",plan.strategy||"Add your approach in the brief.");
  if(plan.target){add(details,"h3","","Success measure");add(details,"p","",plan.target)}
  if(editing&&tabLevel("overview")==="edit")drawLinks(details);
  if(viewKeys().includes("library")&&plan.library?.items?.length)
    action(details,plan.type==="campaign"?"View campaign documents →":"View project documents →",()=>selectSection("library"),"workLink");
  if(!viewKeys().includes("team"))return drawScheduleSummary(details);
  const group=add(body,"div","summary");
  drawScheduleSummary(group);
  add(group,"h3","","Team");
  const preview=plan.team.slice(0,5);
  for(const m of preview){
    const count=editing&&showsSchedule()?memberTasks(scopedPlan,m.name).length:null;
    const assigned=count===null?"":" · "+count+(count===1?" task":" tasks");
    action(group,m.name+assigned,()=>editing?openTeamMember(m.name):selectSection("team"),"workLink");
  }
  if(preview.length<plan.team.length)action(group,"View all "+plan.team.length+" members →",()=>selectSection("team"));
  else if(editing)action(group,plan.team.length?"Manage team →":"Build your team →",()=>selectSection("team"));
}
function openWorkstream(i){
  const tab=scheduleTab(plan.type!=="role");
  selectSection(tab);
  get("filter").value=String(i);
  get("filter").onchange();
  get(tab+"Tab").focus();
}
function drawScheduleSummary(root){
  for(const item of plan.briefSections??[]){
    add(root,"h3","",item.title);
    add(root,"p","reviewText",item.body);
  }
  const groups=sectionNames(plan);
  if(groups.length&&showsSchedule()){
    add(root,"h3","","Workstreams");
    groups.forEach((name,i)=>{
      const row=add(root,"div","workstream");
      action(row,name+"\u00a0→",()=>openWorkstream(i),"workLink");
      if(editing||hosted){
        const {done,total}=phaseRows.get(name);
        const meter=add(row,"progress");
        meter.max=total||1;
        meter.value=done;
        meter.setAttribute("aria-label",name+" completion");
        add(row,"small","",done+" / "+total+" done");
      }
    });
  }
  drawReviewDates(root,plan.reviews??tasks.filter(t=>t.kind==="meeting").map(t=>({date:t.start,name:t.name})));
}
function drawReviewDates(root,meetings){
  if(meetings.length){
    add(root,"h3","","Scheduled reviews");
    const dates=add(root,"div","reviewDates");
    dates.id="dates";
    for(const {date,name} of meetings){
      const time=add(dates,"time","",shortDate(date));
      time.dateTime=date;
      if(name)add(time,"span","",name);
    }
  }
}

function metricStrip(root,pairs){
  const strip=add(root,"div","metrics");
  for(const [label,value] of pairs){
    const item=add(strip,"div");
    add(item,"b","",String(value));add(item,"small","",label);
  }
}
function recordView(key){
  const root=get("records");
  root.replaceChildren();
  const top=viewHeading(root,get(key+"Tab").textContent);
  if(!editing&&typeof managedRecords==="function")return managedRecords(root,key);
  if(editing&&["library","deliverables"].includes(key))mountRunWork(root,key==="library"?"documents":key);
  if(key==="library")return drawLibrary(root,top);
  if(editing)editRecords(root,top,key);
}
const libraryState={folder:"",query:"",type:"",linkStatus:"",expandedFolders:new Set()};
const currentLibrary=()=>plan.library??{folders:[],items:[]};
function onlineFileURL(item){
  const base=location.pathname.split("/preview/")[0];
  if(!/^\/(?:(?:workspace|shared)\/plans\/w-[a-f0-9]{64}|projects\/[a-z0-9-]+)$/.test(base))throw Error("Open the saved online plan.");
  return location.origin+base+"/files"+(item?"/"+item.id:"");
}
function drawLibrary(root,top,lib=currentLibrary()){
  const writable=editing&&tabLevel("library")==="edit";
  const filters=add(root,"div","viewFilters libraryFilters");
  const search=add(filters,"input");
  search.type="search";
  search.placeholder="Search library";
  search.setAttribute("aria-label",search.placeholder);
  search.value=libraryState.query;
  const choices=editing?add(filters,"div","libraryChoices"):filters;
  const folder=add(choices,"select");
  folder.setAttribute("aria-label","Filter by folder or section");
  filingOptions(folder,lib,libraryState.folder,true);
  folder.hidden=hosted&&!lib.items.some(doc=>doc.folder||doc.section);
  const types=[...new Set(lib.items.map(documentKind))].sort();
  const kind=timeSelect(choices,"Filter by document type",[["","All types"],...types.map(type=>[type,type])]);
  if(types.includes(libraryState.type))kind.value=libraryState.type;
  const links=editing&&taskDocumentsVisible()?documentLinkFilter(choices,"Filter by task links",[
    ["","All documents"],["linked","Linked to tasks"],["unlinked","Not linked to tasks"]
  ]):null;
  if(links){
    links.value=libraryState.linkStatus;
    links.onchange=display;
  }
  const updateFilters=libraryFilterToggle(filters,folder,kind,links);
  librarySwitch(filters,display);
  if(editing)libraryToolbar(top,filters,writable);
  const sources=editing?librarySources():null;
  const {expandedFolders}=libraryState;
  const list=add(root,"div","libraryList");
  let showCards;
  function display(){
    if(libraryView==="list"||!showCards){
      stopLibrary();
      showCards=undefined;
    }
    updateFilters();
    libraryState.folder=folder.value;
    libraryState.type=kind.value;
    libraryState.linkStatus=links?.value??"";
    libraryState.query=search.value;
    const query=search.value.trim().toLowerCase();
    list.replaceChildren();
    const matches=lib.items.filter(doc=>(!folder.value||folder.value===filingValue(doc))&&
      (!kind.value||kind.value===documentKind(doc))&&
      (!links?.value||sources.has(doc.id)===(links.value==="linked"))&&
      [doc.title,documentKind(doc),doc.filename,doc.section,doc.folder,doc.url].join(" ").toLowerCase().includes(query));
    const groups=editing?libraryGroups(list,lib,matches,expandedFolders,display):
      matches.length?[{root:list,items:matches}]:[];
    if(groups.length){
      if(libraryView==="grid"){
        showCards??=documentGrid(writable?lib:null,sources);
        showCards(groups);
      }else if(editing)libraryRowGroups(groups,writable?lib:null,sources);
      else if(document.body.dataset.libraryPortal==="true")reviewedFileRows(list,matches);
      else documentTable(list,matches,null);
    }
    if(!list.children.length)add(list,"p",lib.items.length?"":"requestPlaceholder",lib.items.length?"No matching documents.":editing?"Upload a file or link a document to get started.":"No shared documents.");
  }
  search.oninput=folder.onchange=kind.onchange=display;
  display();
}
