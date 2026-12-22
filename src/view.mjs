plan=createPlan("Untitled project",todayISO.slice(0,7));
// Capture only the initial, unrendered document. Downloads carry data, never a live dialog.
const template=document.documentElement.cloneNode(true);
// Only the standalone starter contains a gallery. A saved copy carries one plan.
template.querySelector("#exampleGallery")?.remove();
const gallery=get("exampleGallery");
function openExample(){
  const type=new URLSearchParams(location.search).get("example");
  if(!planTypes.includes(type))return "base";
  const sample=JSON.parse(get("exampleData").textContent).find(item=>item.type===type);
  plan=validatePlan(sample);
  if(location.hash==="#library")section="library";
  const nav=get("exampleNav");
  document.body.prepend(nav);
  nav.hidden=false;
  get("backToExamples").href="?draft="+crypto.randomUUID();
  nav.querySelector('a[href="?example='+type+'"]').setAttribute("aria-current","page");
  return "example-"+type+"-v1";
}
let storeForPage;
let lastUndo;
let hideNotice;
let unsaved=false;
const localNote="Edits stay in this browser. More → Save copy downloads the edited HTML file.";
function notice(message,canUndo=false) {
  clearTimeout(hideNotice);
  get("noticeText").textContent=message;
  get("undo").hidden=!canUndo;
  get("notice").hidden=false;
  hideNotice=setTimeout(()=>{get("notice").hidden=true;},canUndo?7500:4200);
}
function storageMessage(message,warning=false) {
  get("storageNote").textContent=message;
  get("storageNote").classList.toggle("warning",warning);
  get("saveCopy").classList.toggle("warning",warning);
}

function openPlan() {
  const raw=get("baseline").textContent;
  let edition=gallery&&!shared&&raw==="null"?openExample():"base";
  if (raw!=="null"&&!location.search.startsWith("?draft=")) {
    try {
      ({plan,edition}=decodePlan(raw));
    } catch {
      storageMessage("This copy has damaged data. Return to the last saved file.",true);
      for (const btn of document.querySelectorAll("header button")) btn.disabled=true;
      return false;
    }
  }
  if(location.hash==="#analytics"&&plan.tabs?.some(tab=>tab.id==="analytics"&&tab.visible))section="analytics";
  if(shared){
    revision=edition==="base"?null:edition;
    storageMessage("Shared plan · Refresh to see agent edits.");
    return true;
  }
  try {
    storeForPage=planStore(()=>window.localStorage,location.pathname+location.search,edition);
    const restored=storeForPage.load();
    if(restored) plan=restored;
    storageMessage((restored?"Restored browser edits. ":"")+localNote);
  } catch {
    storeForPage=null;
    storageMessage("Browser storage unavailable. Use More → Save copy to keep your edits.",true);
  }
  return true;
}
function saveCopy() {
  try {
    const snapshot=encodePlan(plan,crypto.randomUUID());
    template.querySelector("#baseline").textContent=snapshot;
    const file=new Blob(["<!doctype html>\n",template.outerHTML],{type:"text/html;charset=utf-8"});
    const url=URL.createObjectURL(file);
    const link=add(document.body,"a");
    link.href=url;
    link.download=(plan.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "rudi-project")+"-"+todayISO+".html";
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    notice("Check Downloads for your editable copy.");
  } catch {
    storageMessage("The download could not start. Keep this tab open and try Save copy again.",true);
  }
}

function commit(next,undo=false) {
  if (JSON.stringify(plan)===JSON.stringify(next)) return;
  const before=plan;
  lastUndo=undo ? null : ()=>commit(before,true);
  plan=next;
  if(shared){
    render();saveShared(next);return;
  }
  unsaved=!storeForPage?.save(plan);
  render();
  storageMessage(unsaved?"Storage unavailable or another tab made changes. Use More → Save copy before closing.":localNote,unsaved);
  notice(unsaved?"Use More → Save copy to keep edits":undo?"Undone · Saved in this browser":"Saved in this browser",!undo);
}
function applyEdit(t,changes) {
  const base=editableWeek();
  commit(updateTask(base,{...base.tasks.find(item=>item.id===t.id),...changes}));
}
// Both views and the blank canvas edit the same project object.
function editor() {
  const form=add(content,"form","editor");
  const info=add(form,"div","editInfo");
  info.setAttribute("aria-live","polite");
  function field(label,type,value,options={}) {
    const wrap=add(form,"label","editField"+(options.wide?" wide":""));
    add(wrap,"span","",label);
    const el=add(wrap,["select","textarea"].includes(type)?type:"input");
    if(el.tagName==="INPUT") el.type=type;
    if(options.choices) for (const [key,text] of options.choices) add(el,"option","",text).value=key;
    if(options.suggestions?.length) {
      const list=add(wrap,"datalist");
      list.id="options-"+form.elements.length;
      el.setAttribute("list",list.id);
      for (const suggestion of new Set(options.suggestions)) add(list,"option").value=suggestion;
    }
    el.value=value;
    el.required=Boolean(options.required);
    if(options.max) el.maxLength=options.max;
    if(type==="date") [el.min,el.max]=workBounds(plan);
    return el;
  }
  function finish(text,save,hint="") {
    form.append(info);
    info.textContent=hint;
    const actions=add(form,"div","editActions");
    button(actions,"cancel","Cancel",()=>panel.close()).textContent="Cancel";
    add(actions,"button","saveEdit",text).type="submit";
    form.addEventListener("submit",event=>{
      event.preventDefault();
      try {
        save(event.submitter);
        panel.close();
      } catch (error) {
        info.classList.add("warning");
        info.textContent=error.message;
      }
    });
  }
  return {form,field,finish};
}
function showProject(type=plan.type) {
  const creating=pristinePlan();
  const label=type[0].toUpperCase()+type.slice(1);
  showPanel("RUDI Projects",label+" brief",type==="role"?"Organize sections by responsibility. Tasks and deliverables can repeat indefinitely. Choose a week to see past work.":"Set a starting month for the three-month schedule.",palette[0][0]);
  const {field,finish}=editor();
  const title=field(label+" name","text",creating?"":plan.name,{max:90,wide:true,required:true});
  const month=field("Starting month","month",plan.month,{required:true,wide:true});
  month.min="1900-01";
  month.max="2099-12";
  const objective=field("Objective","text",plan.objective,{wide:true,max:600});
  const strategy=type==="role"?field("Job description","textarea",plan.strategy,{wide:true,max:5000}):
    field(type==="campaign"?"Audience and approach":"Scope and approach","text",plan.strategy,{wide:true,max:600});
  if(type==="role")strategy.rows=6;
  const target=field("Success measure","text",plan.target,{wide:true,max:600});
  finish(creating?"Create "+type:"Save brief",()=>{
    if(title.value.trim()==="Untitled project")throw Error("Choose another name.");
    if(creating)section="overview";
    const source=creating?createPlan(title.value,month.value,type):plan;
    commit(validatePlan({...source,type,name:title.value,month:month.value,objective:objective.value,strategy:strategy.value,target:target.value}));
  });
  title.focus();
  title.select();
}
function showSection(previous) {
  showPanel(plan.name,previous?"Rename section":"Add section","",palette[0][0]);
  const {field,finish}=editor();
  const label=field("Section name","text",previous||"",{max:60,required:true,wide:true});
  label.placeholder=plan.type==="role"?"e.g. Manage the inbox":"e.g. Research";
  finish(previous?"Rename section":"Add section",()=>{
    const next=editSection(plan,label.value,previous);
    if(previous)folded.delete(previous);
    const name=label.value.trim();
    if(activePhase&&(!previous||previous===activePhase))activePhase=name;
    folded.delete(name);
    if(!["gantt","list"].includes(section))section="gantt";
    commit(next);
    const index=sectionNames(next).indexOf(name);
    get("phase-"+index)?.parentElement.scrollIntoView({block:"nearest"});
  },previous?"Tasks and subtasks stay together.":"You can add tasks to this section later.");
  label.focus();
}
function phaseField(field,group,onChange) {
  const names=sectionNames(plan);
  const selected=names.indexOf(group);
  const role=plan.type==="role";
  const picker=names.length ? field(role?"Responsibility":"Phase","select",selected<0?"":String(selected),{
    required:true,choices:[["",role?"Choose a responsibility":"Choose a phase"],...names.map((name,i)=>[String(i),name]),["new",role?"+ New responsibility":"+ New phase"]]
  }) : null;
  const name=field(role?"New responsibility":"New phase name","text","",{max:60,wide:Boolean(picker)});
  name.placeholder=role?"e.g. Manage the inbox":"e.g. Research";
  function syncPhase() {
    const creating=!picker || picker.value==="new";
    name.parentElement.hidden=!creating;
    name.disabled=!creating;
    name.required=creating;
  }
  picker?.addEventListener("change",()=>{
    syncPhase();
    onChange(names[picker.value] || "");
  });
  syncPhase();
  return ()=>{
    if (name.disabled) return names[picker.value];
    const value=name.value.trim();
    if (names.some(n=>n.toLowerCase()===value.toLowerCase()))
      throw Error(role?"Choose the existing responsibility from the list.":"That phase already exists. Choose it from the Phase list.");
    return value;
  };
}
function suggestedDates(group) {
  const [from,to]=bounds(plan);
  if(chosenWeek){
    const today=localDay();
    const date=today>=chosenWeek&&today<=addDays(chosenWeek,6)?today:chosenWeek;
    const start=date<from?from:date;
    return {start,end:start};
  }
  const members=tasks.filter(task=>task.group===group);
  const firstDay=members.length ? members.map(task=>task.start).sort()[0] : from;
  const lastDay=members.length ? members.map(task=>task.end).sort().at(-1) : to;
  const day=todayISO<firstDay || todayISO>lastDay ? firstDay : todayISO;
  return {start:day,end:iso(Math.min(Date.parse(day)+4*DAY,Date.parse(lastDay)))};
}
function showTask(item,owner="",group="",parent=null) {
  const base=editableWeek();
  if(item)item=base.tasks.find(value=>value.id===item.id);
  const t=item || {id:crypto.randomUUID(),name:"",assignee:owner,group,
    kind:"work",lead:"",notes:"",status:statuses[0],...(parent ? {parentId:parent.id,start:parent.start,end:parent.end} : suggestedDates(group)),needs:[]};
  const actionName=t.parentId?"Add subtask":"Add work item";
  showPanel(plan.name,item?(t.parentId?"Edit subtask":"Edit work item"):actionName,get("period").textContent,palette[0][0],t.id);
  const {form,field,finish}=editor();
  form.classList.add("taskEditor");
  const title=field("Work item name","text",t.name,{max:120,wide:true,required:true});
  title.placeholder="What needs to happen?";
  const kind=field("Type","select",t.kind,{choices:kinds});
  let datesEdited=false;
  const parentChoice=t.parentId ? field("Parent task","select",t.parentId,{choices:[
    ["","Top level in "+t.group],
    ...base.tasks.filter(p=>p.kind==="work"&&!p.parentId&&p.group===t.group).map(p=>[p.id,p.name])
  ]}) : null;
  const readPhase=parentChoice ? ()=>t.group : phaseField(field,t.group,phase=>{
    if (item || datesEdited) return;
    const dates=suggestedDates(phase);
    start.value=dates.start;
    end.value=dates.end;
    syncDates();
  });
  const person=field("Assigned to","text",t.assignee,{max:120,
    suggestions:[...plan.team.map(m=>m.name),...tasks.flatMap(v=>v.assignee.split(",").map(s=>s.trim()).filter(Boolean))]});
  person.placeholder="Names, comma-separated";
  const lead=field("Role","text",t.lead,{max:80,suggestions:tasks.map(v=>v.lead).filter(Boolean)});
  lead.placeholder="Optional";
  const sources=plan.type==="role"?field("Data sources","text",t.sources??"",{
    wide:true,max:600,suggestions:tasks.map(v=>v.sources).filter(Boolean)
  }):null;
  if(sources)sources.placeholder="e.g. Shared inbox, order records";
  const start=field("Start date","date",t.start,{required:true});
  const end=field("Finish date","date",t.end,{required:true});
  function syncDates() {
    end.disabled=singleDay({kind:kind.value});
    if (end.disabled) end.value=start.value;
  }
  kind.addEventListener("change",syncDates);
  for (const date of [start,end]) date.addEventListener("input",()=>{
    datesEdited=true;
    syncDates();
  });
  syncDates();
  const status=field("Status","select",t.status,{wide:true,choices:statuses.map(s=>[s,s])});
  const hasChildren=plan.tasks.some(other=>other.parentId===t.id);
  if(hasChildren){
    status.disabled=t.status==="Done";
    if(!status.disabled)status.querySelector('option[value="Done"]').disabled=true;
    add(status.parentElement,"small","parentHint",status.disabled?
      "All subtasks are done. Reopen one to clear the check.":"This task completes when all its subtasks are done.");
  }
  const readResult=hasChildren?()=>({}):completionFields(field,t,status);
  const repeat=t.parentId||hasChildren?null:repeatPicker(field,t);
  const notes=field("Notes","textarea",t.notes,{max:2000,wide:true});
  const options=[];
  const keep=new Set([...tasks.map(other=>other.id),...t.needs]);
  const others=base.tasks.filter(v=>v.id!==t.id&&keep.has(v.id));
  if (others.length) {
    const area=add(form,"details","dependencies");
    const summary=add(area,"summary");
    const list=add(area,"div","choices");
    const count=()=>{summary.textContent="Depends on ("+options.filter(c=>c.checked).length+")";};
    for (const other of others) {
      const label=add(list,"label","check");
      const control=add(label,"input");
      control.type="checkbox";
      control.checked=t.needs.includes(other.id);
      control.value=other.id;
      control.addEventListener("change",count);
      options.push(control);
      add(label,"span","",other.name+" · "+rangeLabel(other));
    }
    count();
  }
  const conflicts=scheduleIssues(t);
  finish(item?"Save changes":actionName,submitter=>{
    const task={...t,...readResult(),name:title.value,group:readPhase(),assignee:person.value,lead:lead.value,kind:kind.value,
      start:start.value,end:end.value,status:status.value,notes:notes.value,needs:options.filter(c=>c.checked).map(c=>c.value)};
    if(sources)task.sources=sources.value;
    if(parentChoice)task.parentId=parentChoice.value;
    const savedPlan=updateTask(base,task);
    const next=repeat?.value?validatePlan(scheduleSeries(savedPlan,"tasks",task.id,repeat.value)):savedPlan;
    if(chosenWeek && task.start!==t.start && (task.start>addDays(chosenWeek,6)||task.end<chosenWeek))chosenWeek=monday(task.start);
    folded.delete(task.group.trim());
    if(task.parentId)expandedTasks.add(task.parentId);
    if(activePhase&&["gantt","list"].includes(section))activePhase=task.group.trim();
    commit(next);
    rows.get(task.id)?.row.scrollIntoView({block:"nearest"});
    if(submitter?.classList.contains("addSubtask")){
      const saved=next.tasks.find(other=>other.id===task.id);
      queueMicrotask(()=>showTask(null,saved.assignee,saved.group,saved));
    }
  },conflicts.length?"Check dates against "+conflicts.map(v=>v.name).join(", ")+".":"");
  if(item && !t.parentId && t.kind==="work"){
    const create=add(form.querySelector(".editActions"),"button","addSubtask","Add subtask");
    create.type="submit";
    form.addEventListener("input",()=>{
      create.hidden=kind.value!=="work";
      create.textContent="Save & add subtask";
    });
  }
  if (!item) title.focus();
}
function enableDragging(t,parts) {
  const {row,bar,lane}=parts;
  let drag=null;
  let moved=false;
  row.addEventListener("pointerdown",()=>{moved=false;},true);
  row.addEventListener("click",event=>{
    if (!moved || event.detail===0) showTask(t);
    moved=false;
  });
  bar.addEventListener("pointerdown",event=>{
    if (!event.isPrimary || event.button!==0 || drag) return;
    const scale=lane.getBoundingClientRect().width/days;
    if (!scale) return;
    drag={id:event.pointerId,x:event.clientX,scale,mode:event.target.dataset.edge||"move",start:t.start,end:t.end};
    bar.setPointerCapture(event.pointerId);
    document.addEventListener("keydown",cancelOnEscape);
  });
  function preview(event) {
    if (!drag || drag.id!==event.pointerId) return;
    const diff=event.clientX-drag.x;
    if (!moved && Math.abs(diff)<3) return;
    moved=true;
    row.classList.add("dragging");
    [drag.start,drag.end]=shiftDates(plan,t,drag.mode,Math.round(diff/drag.scale));
    positionBar(parts,{...t,start:drag.start,end:drag.end});
  }
  function finish(event,commit) {
    if (!drag || (event && drag.id!==event.pointerId)) return;
    const {id,start,end}=drag;
    drag=null;
    document.removeEventListener("keydown",cancelOnEscape);
    if (bar.hasPointerCapture(id)) bar.releasePointerCapture(id);
    row.classList.remove("dragging");
    if (moved && commit) applyEdit(t,{start,end});
    positionBar(parts,t);
  }
  function cancelOnEscape(event) {
    if (event.key==="Escape") {
      moved=true;
      finish(null,false);
    }
  }
  bar.addEventListener("pointermove",preview);
  bar.addEventListener("pointerup",event=>{preview(event);finish(event,true);});
  bar.addEventListener("pointercancel",event=>finish(event,false));
  bar.addEventListener("lostpointercapture",event=>finish(event,false));
}
function renderEditorControls(pristine,phases){
  get("chart").classList.toggle("rolePlan",plan.type==="role");
  drawWeekPicker();
  if(plan.type==="role")drawRoleSources();
  get("projectSettings").title=pristine?"New project":plan.name+" · Edit "+plan.type+" brief";
  get("empty").hidden=Boolean(phases.length);
  if(gallery)gallery.hidden=!pristine||shared;
  get("welcome").textContent=pristine?(gallery?"Plan work for people and AI agents":"What are you planning?"):"Add your first work item";
  get("intro").textContent=pristine?"Choose a starting point. Add your team and set the timeline.":
    "Add a section in the toolbar or name one when you add the first task.";
  get("startProject").textContent=pristine?"New project":"Add work item";
  get("startProject").onclick=pristine?()=>showProject("project"):()=>showTask();
  const assigned=tasks.filter(t=>t.assignee).length;
  const done=tasks.filter(t=>t.status==="Done").length;
  const issues=tasks.filter(t=>scheduleIssues(t).length).length;
  get("progress").textContent=assigned+" of "+tasks.length+" assigned · "+done+" done"+(issues?" · "+issues+" with date conflicts":"");
}
function editorControls(start){
  if(!start&&plan.type==="role"&&section==="overview")drawRoleBrief();
  get("startCampaign").hidden=!start;
  get("startRole").hidden=!start;
  get("addTask").hidden=start;
  get("addSection").hidden=start;
  get("progress").hidden=start;
  get("newPlan").hidden=start||!!shared;
  get("exportPlan").hidden=start;
  get("saveCopy").hidden=start;
  get("print").hidden=start;
}
get("projectSettings").onclick=()=>showProject();
get("startCampaign").onclick=()=>showProject("campaign");
get("startRole").onclick=()=>showProject("role");
if(gallery)get("newPlan").textContent="New or explore examples";
get("newPlan").onclick=()=>{const link=new URL(location.href);link.search="?draft="+crypto.randomUUID();window.open(link,"_blank","noopener")};
get("exportPlan").onclick=exportPlan;
get("customizeTabs").onclick=customizeTabs;
get("workspaceSettings").onclick=workspaceSettings;
get("addSection").onclick=()=>showSection();
get("addTask").addEventListener("click",()=>showTask(null,"",["gantt","list"].includes(section)?activePhase:""));
get("saveCopy").addEventListener("click",saveCopy);
get("undo").addEventListener("click",()=>lastUndo?.());
window.addEventListener("beforeunload",event=>{
  if (unsaved) { event.preventDefault(); event.returnValue=true; }
});
const more = get("moreActions");
function closeCommands() {
  more.open = false;
  more.querySelector("summary").focus({preventScroll:true});
}
more.addEventListener("keydown", event => {
  if (event.key === "Escape" && more.open) closeCommands();
});
document.addEventListener("click", event => {
  if (!more.open) return;
  if (!more.contains(event.target)) more.open = false;
  else if (event.target.closest("button")) closeCommands();
});
more.addEventListener("focusout", event => {
  if (event.relatedTarget && !more.contains(event.relatedTarget)) more.open = false;
});
get("print").addEventListener("click",()=>window.print());
function showMember(member,type){
  const agent=type==="agent";
  showPanel(plan.name,(member?"Edit ":"Add ")+(agent?"agent":"human"),agent?"Describe the assignment. This does not authorize tool access.":"Add a person who can own tasks or supervise agents.",palette[0][0]);
  const {field,finish}=editor();
  const inputs={};
  inputs.name=field("Name","text",member?.name??"",{required:true,max:100});
  inputs.role=field("Role","text",member?.role??"",{max:120});
  if(agent){
    for(const [key,label] of [["skills","Skills"],["connectors","Connectors"],["context","Data sources and context"],["permissions","Permissions and approval rules"]])
      inputs[key]=field(label,"text",member?.[key]??"",{wide:true,max:600});
    const humans=plan.team.filter(m=>m.type==="human").map(m=>[m.name,m.name]);
    inputs.supervisor=field("Human supervisor","select",member?.supervisor??"",{choices:[["","Unassigned"],...humans],wide:true});
  }
  finish("Save member",()=>{
    const next={type};
    for(const [key,el] of Object.entries(inputs))next[key]=el.value;
    commit(putMember(plan,next,member?.name));
  },agent?"Reference connector names only. Never enter credentials.":"");
  inputs.name.focus();
}
function exportPlan(){
  const id=plan.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,64).replace(/^-|-$/g,"")||"plan";
  const link=add(document.body,"a");
  link.href=URL.createObjectURL(new Blob([encodePlan(plan,id)],{type:"application/json"}));
  link.download=id+".rudi.json";
  link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
