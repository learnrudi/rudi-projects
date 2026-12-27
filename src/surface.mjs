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

// The editor rebuilds rows after a save. Remember the original row even
// when a reviewed dependency opens another task in the same panel.
let returnTask;
panel.addEventListener("close",()=>{
  if(panel.open)return;
  if(returnTask)rows.get(returnTask)?.row.focus({preventScroll:true});
  returnTask=null;
});
function showPanel(section,title,sub,tone,taskId=null) {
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
  if(editing)tasks=editorWindow().tasks;
  rows.clear();
  branches.clear();
  phaseRows.clear();
  get("rows").replaceChildren();
  grid=cloudGrid();
  const pristine=pristinePlan();
  get("title").textContent=pristine?"Workforce":plan.name;
  get("projectSettings").title=editing&&!previewSession?plan.name+" · Edit "+plan.type+" brief and dates":plan.name;
  document.title=pristine?"RUDI Workforce":plan.name+" · RUDI Workforce";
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
    if(allowed.includes(linked))section=linked;
    else if(allowed.includes(saved))section=saved;
  }
  selectSection(section,true);
}
get("workspaceTabs").addEventListener("scroll",event=>tabEdges(event.currentTarget),{passive:true});
new ResizeObserver(revealSelectedTab).observe(get("workspaceTabs"));
for(const tab of get("workspaceTabs").querySelectorAll('button[id$="Tab"]'))tab.onclick=()=>selectSection(tab.id.slice(0,-3));
get("closeDetails").onclick=()=>panel.close();
panel.addEventListener("click",event=>{
  if (event.target !== panel) return;
  const r = panel.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) panel.close();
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
  if(switching&&y&&["gantt","list"].includes(name)&&!get("schedule").hidden){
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
    if(clearLink||history.state?.workforceTab!==name){
      // Keep separate browser tabs independent and never persist a plan or access decision.
      try{
        history.replaceState({...history.state,workforceTab:name},"",clearLink?location.href.split("#")[0]:undefined);
      }catch{ /* Sandboxed embeds can disable history changes. Navigation still works. */ }
    }
  }
  get("workspaceTabs").hidden=start;

  get("overview").hidden=start||name!=="overview";
  get("team").hidden=start||name!=="team";
  get("schedule").hidden=!start&&!["gantt","list"].includes(name);
  for(const tab of get("workspaceTabs").querySelectorAll('button[id$="Tab"]')){
    const key=tab.id.slice(0,-3);
    tab.hidden=!allowed.includes(key);
    tab.setAttribute("aria-pressed",String(key===name));
  }
  const records=get("records");
  stopLibrary();
  records.hidden=start||["overview","team","gantt","list"].includes(name);
  if(!records.hidden){
    records.setAttribute("aria-label",get(name+"Tab").textContent);
    recordView(name);
    if(switching)records.scrollTop=0;
  }
  if(!start&&["list","gantt"].includes(name)){
    setView(name==="list");
    if(switching){
      chart.scrollTop=anchor?chart.scrollTop+anchor.getBoundingClientRect().top-top:y;
      if(name==="gantt")chart.scrollLeft=ganttScroll;
    }
    refreshViewport();
  }
  if(editing)editorControls(start);
  get("period").hidden=start;
  if(!start)revealSelectedTab();
}
let rosterFilter="all";
function rosterTools(root){
  const bar=add(root,"div","rosterBar");
  const options=add(bar,"div","teamFilter");
  options.setAttribute("role","group");
  options.setAttribute("aria-label","Team type");
  const buttons=[];
  for(const [value,label] of [["all","All"],["human","Humans"],["agent","Agents"]]){
    const control=action(options,label,()=>{rosterFilter=value;refresh()},"teamChoice");
    control.value=value;
    buttons.push(control);
  }
  const empty=add(root,"p","helper");
  function refresh(){
    const members=[...root.querySelectorAll(".member[data-type]")];
    for(const button of buttons){
      button.setAttribute("aria-pressed",String(button.value===rosterFilter));
      const count=members.filter(row=>button.value==="all"||button.value===row.dataset.type).length;
      button.dataset.count=count;
    }
    for(const member of members)member.hidden=rosterFilter!=="all"&&member.dataset.type!==rosterFilter;
    for(const group of root.querySelectorAll(".teamGroup"))updateGroupCount(group);
    empty.hidden=members.some(row=>!row.hidden);
    empty.textContent=rosterFilter==="agent"?"No agents visible.":rosterFilter==="human"?"No humans visible.":"No team members yet.";
  }
  return {refresh};
}
const showsSchedule=()=>viewKeys().some(key=>key==="gantt"||key==="list");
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
function updateGroupCount(group){
  const count=group.querySelectorAll(".member:not([hidden])").length;
  group.hidden=!count;
  group.querySelector(".groupSize").textContent=count;
}

// A group is display text only. Work from the roster already visible to this viewer.
function teamSections(root,members){
  const groups=new Map();
  for(const member of members.values()){
    const name=member.teamGroup||"";
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name).push(member);
  }
  const other=groups.get("");
  groups.delete("");
  const grouped=groups.size>0;
  root.classList.toggle("groupedTeam",grouped);
  root.classList.toggle("peopleOnly",grouped&&[...members.values()].every(m=>m.type==="human"));
  if(!grouped)return [[root,other??[]]];
  if(other)groups.set("",other);
  return Array.from(groups,([name,rows],i)=>{
    const group=add(root,"section","teamGroup");
    const heading=add(group,"h3","",name||"Ungrouped");
    heading.id="team-group-"+i;
    group.setAttribute("aria-labelledby",heading.id);
    add(heading,"span","groupSize",String(rows.length)).setAttribute("aria-hidden","true");
    return [group,rows];
  });
}

function drawTeam(){
  const root=get("team");
  root.replaceChildren();
  const controls=viewHeading(root,"Team");
  const roster=editing||hosted?rosterTools(root):null;
  if(editing&&tabLevel("team")==="edit"){
    if(viewerPermissions)viewAction(controls,"Manage access",()=>viewerPermissions(),"settings","Access");
    if(onlinePlan)viewAction(controls,"Invite team",inviteTeam,"link","Invite");
    viewAction(controls,"Add human",()=>showMember(null,"human"),"plus","Human");
    viewAction(controls,"Add agent",()=>showMember(null,"agent"),"plus","Agent");
  }
  const members=new Map(plan.team.map(m=>[m.name,m]));
  if(editing)for(const task of tasks)for(const name of task.assignee.split(",").map(v=>v.trim()))
    if(name&&!members.has(name))members.set(name,{name,type:"unlinked"});
  if(members.size){
    const labels=[["memberType","Type"],["memberName","Name"],["memberRole","Role"],["supervisor","Supervisor"]];
    if(editing)labels.push(["memberAccess","Access level"]);
    if(roster&&showsSchedule())labels.push(["memberLoad","Tasks done"]);
    columnHead(root,"teamGrid",labels);
  }
  for(const [section,people] of teamSections(root,members))for(const m of people){
    const list=memberTasks(editing?scopedPlan:plan,m.name);
    const row=add(section,"div","member");
    row.dataset.name=m.name;
    row.dataset.type=m.type;
    const head=add(row,editing?"button":"div","memberHeading teamGrid");
    if(editing){
      head.type="button";
      head.setAttribute("aria-haspopup","dialog");
      head.setAttribute("aria-controls","panel");
      head.onclick=()=>openMember(m,head);
    }
    add(head,"small","caption memberType",m.type==="unlinked"?"Guest":m.type);
    add(head,"b","memberName",m.name||"Unassigned");
    labeledValue(head,"small","memberRole","Role",m.role||"—");
    if(m.type==="agent")labeledValue(head,"small","supervisor","Supervisor",m.supervisor||"Unassigned");
    else add(head,"small","supervisor notApplicable","—");
    if(editing){
      if(m.type==="human")labeledValue(head,"small","memberAccess","Access",accessLabel(m));
      else add(head,"small","memberAccess notApplicable","—");
    }
    if(roster)memberProgress(head,list);
  }
  roster?.refresh();
}
function drawOverview(){
  const root=get("overview");
  if(plan.type==="project"&&typeof drawProjectOverview==="function")return drawProjectOverview(root);
  root.replaceChildren();
  const controls=viewHeading(root,plan.type==="campaign"?"Campaign brief":plan.type==="role"?"Role brief":"Project brief");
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
  if(editing&&(enabled(plan,"outreach")||plan.deliverables?.length))drawMetrics(root);
  else if(tasks.length){
    const total=status=>tasks.filter(t=>t.status===status).length;
    metricStrip(root,statuses.map(status=>[status,total(status)]));
  }else progress.hidden=true;
  if(editing&&shared&&plan.type==="campaign"&&document.body.dataset.materials){
    const links=add(root,"nav","controls");
    links.setAttribute("aria-label","Campaign materials");
    links.style.flexWrap="wrap";
    for(const file of document.body.dataset.materials.split(",")){
      if(file.endsWith(".html")&&(!enabled(plan,"outreach")||plan.prospects.length))continue;
      const link=add(links,"a","textAction",file==="Campaign.md"?"Brief":file.split(".")[0]);
      link.href=location.pathname+"/"+encodeURIComponent(file);
      link.target="_blank";
      link.rel="noopener noreferrer";
    }
  }
  const body=add(root,"div","brief");
  const details=add(body,"div");
  if(editing&&enabled(plan,"outreach"))campaignFollowUps(details);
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
    const role=m.role||m.type;
    const count=editing&&showsSchedule()?memberTasks(scopedPlan,m.name).length:null;
    const assigned=count===null?"":" · "+count+(count===1?" task":" tasks");
    action(group,m.name+" · "+role+assigned,()=>editing?openTeamMember(m.name):selectSection("team"),"workLink");
  }
  if(preview.length<plan.team.length)action(group,"View all "+plan.team.length+" members →",()=>selectSection("team"));
  else if(editing)action(group,plan.team.length?"Manage team →":"Build your team →",()=>selectSection("team"));
}
function openWorkstream(i){
  const tab=viewKeys().includes("gantt")?"gantt":"list";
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
  if(groups.length&&viewKeys().some(key=>key==="gantt"||key==="list")){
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
  if(key==="library")return drawLibrary(root,top);
  if(editing)editRecords(root,top,key);
}
const libraryState={folder:"",query:"",type:""};
const currentLibrary=()=>plan.library??{folders:[],items:[]};
function onlineFileURL(item){
  const base=location.pathname.split("/preview/")[0];
  if(!/^\/(?:(?:workspace|shared)\/plans\/w-[a-f0-9]{64}|projects\/[a-z0-9-]+)$/.test(base))throw Error("Open the saved online plan.");
  return location.origin+base+"/files"+(item?"/"+item.id:"");
}
function drawLibrary(root,top,lib=currentLibrary()){
  const writable=editing&&tabLevel("library")==="edit";
  if(writable)libraryActions(top);
  const filters=add(root,"div","viewFilters libraryFilters");
  const search=add(filters,"input");
  search.type="search";
  search.placeholder="Search library";
  search.setAttribute("aria-label",search.placeholder);
  search.value=libraryState.query;
  const folder=add(filters,"select");
  folder.setAttribute("aria-label","Filter by folder or section");
  filingOptions(folder,lib,libraryState.folder,true);
  folder.hidden=hosted&&!lib.items.some(doc=>doc.folder||doc.section);
  const types=[...new Set(lib.items.map(documentKind))].sort();
  const kind=timeSelect(filters,"Filter by document type",[["","All types"],...types.map(type=>[type,type])]);
  if(types.includes(libraryState.type))kind.value=libraryState.type;
  const updateFilters=libraryFilterToggle(filters,folder,kind);
  librarySwitch(filters,display);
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
    libraryState.query=search.value;
    const query=search.value.trim().toLowerCase();
    list.replaceChildren();
    const matches=lib.items.filter(doc=>(!folder.value||folder.value===filingValue(doc))&&
      (!kind.value||kind.value===documentKind(doc))&&
      [doc.title,documentKind(doc),doc.filename,doc.section,doc.folder,doc.url].join(" ").toLowerCase().includes(query));
    if(matches.length){
      if(libraryView==="grid"){
        showCards??=documentGrid(writable?lib:null);
        list.append(showCards(matches));
      }else if(!editing&&document.body.dataset.libraryPortal==="true")reviewedFileRows(list,matches);
      else documentTable(list,matches,writable?lib:null);
    }
    if(!list.children.length)add(list,"p","",lib.items.length?"No matching documents.":editing?"Upload a file or link a document to get started.":"No shared documents.");
  }
  search.oninput=folder.onchange=kind.onchange=display;
  display();
}
