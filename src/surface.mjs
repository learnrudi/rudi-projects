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
  panel.classList.toggle("taskDrawer",taskId!==null);
  if(!panel.open)returnTask=get("schedule").hidden?null:taskId;
  panel.style.setProperty("--tone",tone);
  get("eyebrow").textContent = section;
  get("detail-title").textContent = title;
  content.replaceChildren();
  add(content,"div","subhead",sub);
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
  panel.querySelector("button").focus({preventScroll:true});
}

function action(parent,label,fn,cls="textAction"){
  const control=button(parent,cls,label,fn);
  control.textContent=label;
  return control;
}
function render() {
  paintBrand();
  tasks=plan.tasks;
  rows.clear();
  branches.clear();
  phaseRows.clear();
  get("rows").replaceChildren();
  grid=calendarGrid();
  const pristine=pristinePlan();
  get("title").textContent=pristine?"Projects":plan.name;
  if(editing)get("projectSettings").title=plan.name+" · Edit project name and timeline";
  document.title=pristine?"RUDI Projects":plan.name+" · RUDI Projects";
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
  syncFolds();
  bindFilter(phases);
  if(editing)renderEditorControls(pristine,phases);
  else get("progress").textContent=plan.caveat;
  if(editing)arrangeTabs();
  const allowed=viewKeys();
  if(allowed.includes("overview"))drawOverview();
  if(allowed.includes("team"))drawTeam();
  selectSection(section);
}
for(const tab of get("workspaceTabs").querySelectorAll("button"))tab.onclick=()=>selectSection(tab.id.slice(0,-3));
get("closeDetails").onclick=()=>panel.close();
panel.addEventListener("click",event=>{
  if (event.target !== panel) return;
  const r = panel.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) panel.close();
});

let section="overview";
const pristinePlan=()=>editing&&plan.name==="Untitled project"&&!plan.tasks.length&&!plan.sections?.length&&!plan.team.length&&!plan.links?.length&&!plan.objective;
function selectSection(name){
  const allowed=viewKeys();
  const details=get("details");
  if(details?.getAttribute("aria-expanded")==="true"){
    details.setAttribute("aria-expanded","false");
    get("overview").replaceChildren();
  }
  if(!allowed.includes(name))name=allowed[0];
  const switching=section!==name;
  section=name;
  const start=pristinePlan();
  get("workspaceTabs").hidden=start;
  if(editing)more.hidden=start;
  get("overview").hidden=start||name!=="overview";
  get("team").hidden=start||name!=="team";
  get("schedule").hidden=!start&&!["gantt","list"].includes(name);
  for(const tab of get("workspaceTabs").querySelectorAll("button")){
    const key=tab.id.slice(0,-3);
    tab.hidden=!allowed.includes(key);
    tab.setAttribute("aria-pressed",String(key===name));
  }
  const records=get("records");
  records.hidden=start||["overview","team","gantt","list"].includes(name);
  if(!records.hidden){
    records.setAttribute("aria-label",get(name+"Tab").textContent);
    recordView(name);
    if(switching)records.scrollTop=0;
  }
  if(!start&&["list","gantt"].includes(name)){
    setView(name==="list");
    if(switching)get("chart").scrollTop=0;
  }
  if(editing)editorControls(start);
  get("period").hidden=start;
}
function drawTeam(){
  const root=get("team");
  const expanded=new Set([...root.querySelectorAll("details[open]")].map(el=>el.dataset.name));
  root.replaceChildren();
  add(root,"div","caption",plan.name);
  add(root,"h2","","Team");
  if(editing){
    const controls=add(root,"div","controls");
    action(controls,"Add human",()=>showMember(null,"human"),"primary");
    action(controls,"Add agent",()=>showMember(null,"agent"),"secondary");
    add(root,"p","helper","Assignments describe responsibility. Agents need a connected host to run.");
  }
  const members=new Map(plan.team.map(m=>[m.name,m]));
  if(editing)for(const task of tasks)for(const name of task.assignee.split(",").map(v=>v.trim()))
    if(!members.has(name))members.set(name,{name,type:"unlinked"});
  for(const m of members.values()){
    const list=memberTasks(plan,m.name);
    const row=add(root,editing?"details":"div","member");
    row.dataset.name=m.name;
    row.open=expanded.has(m.name);
    const head=add(row,editing?"summary":"div","memberHeading");
    add(head,"small","caption",m.type==="unlinked"?"Task":m.type);
    const title=add(head,"span");
    add(title,"b","",m.name||"Unassigned");
    if(m.role)add(title,"small","",m.role);
    if(!editing)continue;
    const active=list.filter(t=>t.status==="In progress").length;
    const blocked=list.filter(t=>t.status==="Blocked").length;
    add(head,"small","memberStatus",[list.length+(list.length===1?" task":" tasks"),
      active?active+" in progress":"",blocked?blocked+" blocked":""].filter(Boolean).join(" · "));
    const info=add(row,"div","memberInfo");
    if(m.type==="agent"){
      for(const key of ["skills","connectors","context","permissions","supervisor"]){
        const line=add(info,"p");
        add(line,"b","",key[0].toUpperCase()+key.slice(1)+" · ");
        line.append(m[key]||"Not specified");
      }
    }
    if(m.type!=="unlinked")action(info,"Edit profile",()=>showMember(m,m.type));
    action(info,"Add task",()=>showTask(null,m.name));
    for(const t of list)action(info,t.name+" · "+t.status,()=>showTask(t),"workLink");
  }
}
function drawOverview(){
  const root=get("overview");
  root.replaceChildren();
  const hero=add(root,"div","hero");
  const intro=add(hero,"div");
  if(plan.objective)add(intro,"p","",plan.objective).id="objective";
  if(editing)action(intro,"Edit brief",()=>showProject(),"textAction");
  if(editing)action(intro,"Customize tabs",customizeTabs);
  const progress=add(hero,"div");
  const done=tasks.filter(t=>t.status==="Done").length;
  add(progress,"h2","completion",done+" of "+tasks.length+" tasks complete");
  const bar=add(progress,"progress");
  bar.max=Math.max(tasks.length,1);bar.value=done;bar.setAttribute("aria-label","Completed tasks");
  const next=tasks.filter(t=>!["Done","Blocked"].includes(t.status)&&t.needs.every(id=>tasks.some(d=>d.id===id&&d.status==="Done"))).sort((a,b)=>a.start.localeCompare(b.start))[0];
  if(next)action(progress,"Next · "+next.name+" →",()=>showTask(next));
  else if(tasks.length>done)add(progress,"p","","Check blocked tasks and dependencies.");
  if(editing&&(plan.type==="campaign"||plan.deliverables?.length))drawMetrics(root);
  else if(tasks.length){
    const total=status=>tasks.filter(t=>t.status===status).length;
    metricStrip(root,statuses.map(status=>[status,total(status)]));
  }else progress.hidden=true;
  if(editing&&shared&&plan.type==="campaign"&&document.body.dataset.materials){
    const links=add(root,"nav","controls");
    links.setAttribute("aria-label","Campaign materials");
    links.style.flexWrap="wrap";
    for(const file of document.body.dataset.materials.split(",")){
      if(file.endsWith(".html")&&plan.prospects.length)continue;
      const link=add(links,"a","textAction",file==="Campaign.md"?"Brief":file.split(".")[0]);
      link.href=location.pathname+"/"+encodeURIComponent(file);
      link.target="_blank";
      link.rel="noopener noreferrer";
    }
  }
  const body=add(root,"div","brief");
  const details=add(body,"div");
  if(plan.strategy||editing)add(details,"h3","",plan.type==="campaign"?"Audience and approach":"Scope and approach");
  if(plan.strategy||editing)add(details,"p","",plan.strategy||"Add your approach in the brief.");
  if(plan.target){add(details,"h3","","Success measure");add(details,"p","",plan.target)}
  if(editing)drawLinks(details);
  if(viewKeys().includes("library")&&plan.library?.items?.length)
    action(details,"View project documents →",()=>selectSection("library"),"workLink");
  drawScheduleSummary(details);
  if(!viewKeys().includes("team"))return;
  const group=add(body,"div");
  add(group,"h3","","Team");
  for(const m of plan.team){
    const role=m.role||m.type;
    const count=editing?memberTasks(plan,m.name).length:0;
    action(group,m.name+" · "+role+(count?" · "+count:""),()=>selectSection("team"),"workLink");
  }
  if(editing)action(group,plan.team.length?"Manage team →":"Build your team →",()=>selectSection("team"));
}
function drawScheduleSummary(root){
  for(const item of plan.briefSections??[]){
    add(root,"h3","",item.title);
    add(root,"p","reviewText",item.body);
  }
  const groups=sectionNames(plan);
  if(groups.length){
    add(root,"h3","","Workstreams");
    groups.forEach((name,i)=>action(root,name+" →",()=>{
      const tab=viewKeys().includes("gantt")?"gantt":"list";
      selectSection(tab);
      get("filter").value=String(i);
      get("filter").onchange();
      get(tab+"Tab").focus();
    },"workLink"));
  }
  const meetings=plan.reviews??tasks.filter(t=>t.kind==="meeting").map(t=>({date:t.start,name:t.name}));
  if(meetings.length){
    add(root,"h3","","Scheduled reviews");
    const dates=add(root,"div","reviewDates");
    dates.id="dates";
    for(const {date,name} of meetings){
      const time=add(dates,"time","",shortDate(date)+", "+date.slice(0,4));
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
  add(root,"div","caption",plan.name);
  const top=add(root,"div","recordTop");
  add(top,"h2","",get(key+"Tab").textContent);
  if(!editing&&typeof managedRecords==="function")return managedRecords(root,key);
  if(key==="library")return drawLibrary(root,top);
  if(editing)editRecords(root,top,key);
}
const libraryState={folder:"",query:""};
const currentLibrary=()=>plan.library??{folders:[],items:[]};
function downloadFile(item){
  const data=Uint8Array.from(atob(item.data),c=>c.charCodeAt(0));
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([data],{type:"application/octet-stream"}));
  link.download=item.filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function drawLibrary(root,top){
  const lib=currentLibrary();
  if(!lib.folders.includes(libraryState.folder))libraryState.folder="";
  if(editing)libraryActions(top);
  const filters=add(root,"div","libraryActions");
  const search=add(filters,"input");
  search.type="search";
  search.placeholder="Search library";
  search.setAttribute("aria-label",search.placeholder);
  search.value=libraryState.query;
  const folder=add(filters,"select");
  folder.setAttribute("aria-label","Filter by folder");
  add(folder,"option","","All folders").value="";
  for(const f of lib.folders)add(folder,"option","",f).value=f;
  folder.value=libraryState.folder;
  folder.hidden=!lib.folders.length;
  const list=add(root,"div","libraryList");
  function display(){
    libraryState.folder=folder.value;
    libraryState.query=search.value;
    const query=search.value.trim().toLowerCase();
    list.replaceChildren();
    for(const doc of lib.items){
      if(folder.value&&folder.value!==doc.folder)continue;
      if(![doc.title,doc.filename,doc.folder,doc.url].join(" ").toLowerCase().includes(query))continue;
      const row=add(list,"div","docRow");
      const line=add(row,"div");
      if(doc.url){
        const link=add(line,"a","",doc.title);
        link.href=doc.url;
        link.target="_blank";
        link.rel="noopener noreferrer";
      }else action(line,doc.title,()=>downloadFile(doc)).setAttribute("aria-label","Download "+doc.title);
      add(line,"small","",(doc.folder||"Unfiled")+" · "+(doc.url?new URL(doc.url).hostname:doc.filename));
      if(!editing)continue;
      action(row,"Edit",()=>documentForm(!doc.url,doc));
      action(row,"Remove",()=>{
        if(confirm("Remove “"+doc.title+"” from this workspace?"))
          saveLibrary({...lib,items:lib.items.filter(i=>i!==doc)});
      });
    }
    if(!list.children.length)add(list,"p","",lib.items.length?"No matching documents.":editing?"Upload a file or link a document to get started.":"No shared documents.");
  }
  search.oninput=folder.onchange=display;
  display();
}
