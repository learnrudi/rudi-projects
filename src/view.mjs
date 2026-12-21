"use strict";
const get = id => document.getElementById(id);
const panel = get("panel");
const content = get("content");
const percent = n => (n * 100 / days) + "%";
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
function guide(container, cls, left, width) {
  const el = add(container,"i",cls);
  el.setAttribute("aria-hidden","true");
  el.style.left = percent(left);
  if (width) el.style.width = percent(width);
}

const today=new Date();
const todayISO=iso(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()));
const palette=[
  "var(--deep-teal)", "#3976D2", "#8254CC", "#BF477C", "#D96B24", "#5F8C36", "var(--teal)"
].map(tone=>[tone, `color-mix(in srgb, ${tone} 14%, var(--paper))`]);
const folded=new Set();
let plan=createPlan("Untitled project",todayISO.slice(0,7));
let first, days, grid, tasks;
const monthLabel=new Intl.DateTimeFormat("en-US",{month:"long",timeZone:"UTC"});
const monthShort=new Intl.DateTimeFormat("en-US",{month:"short",timeZone:"UTC"});
function shortDate(date) {
  return monthShort.format(Date.parse(date))+" "+Number(date.slice(-2));
}
function rangeLabel(t) {
  if(t.start===t.end) return shortDate(t.start);
  if(t.start.slice(0,7)===t.end.slice(0,7)) return shortDate(t.start)+"–"+Number(t.end.slice(-2));
  return shortDate(t.start)+" – "+shortDate(t.end);
}
function span(start,end) {
  return [(Date.parse(start)-first)/DAY,(Date.parse(end)-Date.parse(start))/DAY+1];
}
function calendarGrid() {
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
// Capture only the initial, unrendered document. Downloads carry data, never a live dialog.
const template=document.documentElement.cloneNode(true);
const rows=new Map();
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
  let edition="base";
  if (raw!=="null"&&!location.search.startsWith("?draft=")) {
    try {
      ({plan,edition}=decodePlan(raw));
    } catch {
      storageMessage("This copy has damaged data. Return to the last saved file.",true);
      for (const btn of document.querySelectorAll("header button")) btn.disabled=true;
      return false;
    }
  }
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

function scheduleIssues(task) {
  return tasks.filter(other =>
    (task.needs.includes(other.id) && other.end>=task.start) ||
    (other.needs.includes(task.id) && task.end>=other.start));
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
  commit(updateTask(plan,{...t,...changes}));
}
function setView(isList) {
  get("chart").classList.toggle("listing",isList);
  get("chart").setAttribute("aria-label",isList?"Task list":"Gantt chart");
  get("ganttTab").setAttribute("aria-pressed",String(!isList));
  get("listTab").setAttribute("aria-pressed",String(isList));
  get("hint").textContent=!tasks.length?"":isList?"Select a row to rename or edit a work item.":
    "Drag to move a bar or pull its edges to resize it.";
}
function showPanel(section,title,sub,tone) {
  panel.style.setProperty("--tone",tone);
  get("eyebrow").textContent = section;
  get("detail-title").textContent = title;
  content.replaceChildren();
  add(content,"div","subhead",sub);
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
  panel.querySelector("button").focus({preventScroll:true});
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
    if(type==="date") [el.min,el.max]=bounds(plan);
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
  const label=type==="campaign"?"Campaign":"Project";
  showPanel("RUDI Projects",label+" brief","Set a starting month for the three-month schedule.",palette[0][0]);
  const {field,finish}=editor();
  const title=field(label+" name","text",creating?"":plan.name,{max:90,wide:true,required:true});
  const month=field("Starting month","month",plan.month,{required:true,wide:true});
  month.min="1900-01";
  month.max="2099-12";
  const objective=field("Objective","text",plan.objective,{wide:true,max:600});
  const strategy=field(type==="campaign"?"Audience and approach":"Scope and approach","text",plan.strategy,{wide:true,max:600});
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
  label.placeholder="e.g. Research";
  finish(previous?"Rename section":"Add section",()=>{
    const next=editSection(plan,label.value,previous);
    if(previous)folded.delete(previous);
    const name=label.value.trim();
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
  const picker=names.length ? field("Phase","select",selected<0?"":String(selected),{
    required:true,choices:[["","Choose a phase"],...names.map((name,i)=>[String(i),name]),["new","+ New phase"]]
  }) : null;
  const name=field("New phase name","text","",{max:60,wide:Boolean(picker)});
  name.placeholder="e.g. Research";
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
      throw Error("That phase already exists. Choose it from the Phase list.");
    return value;
  };
}
function suggestedDates(group) {
  const [from,to]=bounds(plan);
  const members=tasks.filter(task=>task.group===group);
  const firstDay=members.length ? members.map(task=>task.start).sort()[0] : from;
  const lastDay=members.length ? members.map(task=>task.end).sort().at(-1) : to;
  const day=todayISO<firstDay || todayISO>lastDay ? firstDay : todayISO;
  return {start:day,end:iso(Math.min(Date.parse(day)+4*DAY,Date.parse(lastDay)))};
}
function showTask(item,owner="",group="",parent=null) {
  const t=item || {id:crypto.randomUUID(),name:"",assignee:owner,group,
    kind:"work",lead:"",notes:"",status:statuses[0],...(parent ? {parentId:parent.id,start:parent.start,end:parent.end} : suggestedDates(group)),needs:[]};
  const actionName=t.parentId?"Add subtask":"Add work item";
  showPanel(plan.name,item?(t.parentId?"Edit subtask":"Edit work item"):actionName,get("period").textContent,palette[0][0]);
  const {form,field,finish}=editor();
  const title=field("Work item name","text",t.name,{max:120,wide:true,required:true});
  title.placeholder="What needs to happen?";
  const kind=field("Type","select",t.kind,{choices:kinds});
  let datesEdited=false;
  const parentChoice=t.parentId ? field("Parent task","select",t.parentId,{choices:[
    ["","Top level in "+t.group],
    ...tasks.filter(p=>p.kind==="work"&&!p.parentId&&p.group===t.group).map(p=>[p.id,p.name])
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
  if(tasks.some(other=>other.parentId===t.id)){
    status.disabled=t.status==="Done";
    if(!status.disabled)status.querySelector('option[value="Done"]').disabled=true;
    add(status.parentElement,"small","parentHint",status.disabled?
      "All subtasks are done. Reopen one to clear the check.":"This task completes when all its subtasks are done.");
  }
  const notes=field("Notes","textarea",t.notes,{max:2000,wide:true});
  const options=[];
  const others=tasks.filter(v=>v.id!==t.id);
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
    const task={...t,name:title.value,group:readPhase(),assignee:person.value,lead:lead.value,kind:kind.value,
      start:start.value,end:end.value,status:status.value,notes:notes.value,needs:options.filter(c=>c.checked).map(c=>c.value)};
    if(parentChoice)task.parentId=parentChoice.value;
    const next=updateTask(plan,task);
    folded.delete(task.group.trim());
    if(task.parentId)collapsedTasks.delete(task.parentId);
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
function positionBar(parts,t) {
  const [start,width]=span(t.start,t.end);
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
  row.setAttribute("aria-label",[t.parentId?"Subtask of "+tasks.find(p=>p.id===t.parentId).name:"",t.name,t.lead,t.assignee||"Unassigned",rangeLabel(t),t.status,issueLabel,"edit task"].filter(Boolean).join(", "));
  positionBar(parts,t);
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
// View state belongs to this editor only. Section folds and parent folds are independent.
const collapsedTasks=new Set();
const branches=new Map();
const bulkFold=get("toggleSubtasks");

function syncFolds() {
  let anyOpen=false;
  for(const [id,{list,control,task}] of branches){
    const closed=collapsedTasks.has(id);
    list.hidden=closed;
    control.setAttribute("aria-expanded",String(!closed));
    const label=(closed?"Expand":"Collapse")+" subtasks for "+task.name;
    control.setAttribute("aria-label",label);
    control.title=label;
    if(!closed)anyOpen=true;
  }
  bulkFold.hidden=!branches.size;
  bulkFold.textContent=anyOpen?"Collapse subtasks":"Expand subtasks";
}
bulkFold.onclick=()=>{
  const collapse=[...branches.keys()].some(id=>!collapsedTasks.has(id));
  collapsedTasks.clear();
  if(collapse)for(const id of branches.keys())collapsedTasks.add(id);
  syncFolds();
};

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
    if(collapsedTasks.has(task.id))collapsedTasks.delete(task.id);else collapsedTasks.add(task.id);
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
  bar.title=milestone?"Drag to move the date":"Drag to move · Pull either edge to resize";
  if (!milestone) {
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
  enableDragging(t,parts);
}
function renderGroup(g,index,children) {
  const section = add(get("rows"),"section","group");
  section.style.setProperty("--tone",g.ink);
  section.style.setProperty("--tint",g.tint);
  const heading = add(section,"h3","phaseHeading");
  const fold = button(heading,"fold",g.name,()=>{
    body.hidden = !body.hidden;
    if (body.hidden) folded.add(g.name); else folded.delete(g.name);
    fold.setAttribute("aria-expanded",String(!body.hidden));
  });
  const body = add(section,"div");
  body.id = "phase-"+index;
  body.hidden=folded.has(g.name);
  fold.setAttribute("aria-expanded",String(!body.hidden));
  fold.setAttribute("aria-controls",body.id);
  // Keep an explicit phase number, including zero, instead of adding a second one.
  if (!/^(?:phase\s+)?\d+\s*(?:[·:–—-]|$)/i.test(g.name))
    add(fold,"span","seq",String(index+1).padStart(2,"0"));
  add(fold,"span","",g.name);
  addChevron(fold);
  const rename=button(heading,"phaseRename","Rename section "+g.name,()=>showSection(g.name));
  rename.title="Rename section";
  rename.textContent="Rename";
  const create=button(heading,"phaseAdd","Add task to "+g.name,()=>showTask(null,"",g.name));
  create.textContent="+ Add task";
  create.setAttribute("aria-haspopup","dialog");
  const roots=tasks.filter(t=>!t.parentId && t.group===g.name);
  for(const root of roots){
    if(children.has(root.id))renderBranch(body,root,children.get(root.id));
    else renderTask(add(body,"div","taskLine"),root);
  }
  if(!roots.length)add(body,"p","emptySection","No tasks yet. Choose + Add task to get started.");
}
function render() {
  paintBrand();
  tasks=plan.tasks;
  rows.clear();
  branches.clear();
  get("rows").replaceChildren();
  grid=calendarGrid();
  const pristine=pristinePlan();
  get("title").textContent=pristine?"Projects":plan.name;
  get("projectSettings").title=plan.name+" · Edit project name and timeline";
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
  get("empty").hidden=Boolean(phases.length);
  get("welcome").textContent=pristine?"What are you planning?":"Add your first work item";
  get("intro").textContent=pristine?"Choose a starting point. Add your team and set the timeline.":
    "Start with a section in the toolbar, or add your first task and name its phase.";
  get("startProject").textContent=pristine?"New project":"Add work item";
  get("startProject").onclick=pristine?()=>showProject("project"):()=>showTask();
  const assigned=tasks.filter(t=>t.assignee).length;
  const done=tasks.filter(t=>t.status==="Done").length;
  const issues=tasks.filter(t=>scheduleIssues(t).length).length;
  get("progress").textContent=assigned+" of "+tasks.length+" assigned · "+done+" done"+(issues?" · "+issues+" with date conflicts":"");
  arrangeTabs();
  drawOverview();drawTeam();selectSection(section);
}
get("projectSettings").onclick=()=>showProject();
get("startCampaign").onclick=()=>showProject("campaign");
get("newPlan").onclick=()=>{const link=new URL(location.href);link.search="?draft="+crypto.randomUUID();window.open(link,"_blank","noopener")};
get("exportPlan").onclick=exportPlan;
get("customizeTabs").onclick=customizeTabs;
get("workspaceSettings").onclick=workspaceSettings;
for(const tab of get("workspaceTabs").querySelectorAll("button"))tab.onclick=()=>selectSection(tab.id.slice(0,-3));
get("addSection").onclick=()=>showSection();
get("addTask").addEventListener("click",()=>showTask());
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
panel.addEventListener("click",event=>{
  if (event.target !== panel) return;
  const r = panel.getBoundingClientRect();
  if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) panel.close();
});

let section="overview";
const pristinePlan=()=>plan.name==="Untitled project"&&!plan.tasks.length&&!plan.sections?.length&&!plan.team.length&&!plan.links?.length&&!plan.objective;
function selectSection(name){
  const allowed=viewKeys();
  if(!allowed.includes(name))name="overview";
  const switching=section!==name;
  section=name;
  const start=pristinePlan();
  get("workspaceTabs").hidden=start;
  more.hidden=start;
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
  get("startCampaign").hidden=!start;
  get("addTask").hidden=start;
  get("addSection").hidden=start;
  get("progress").hidden=start;
  get("newPlan").hidden=start||!!shared;
  get("exportPlan").hidden=start;
  get("saveCopy").hidden=start;
  get("print").hidden=start;
  get("period").hidden=start;
}
function action(parent,label,fn,cls="textAction"){
  const control=button(parent,cls,label,fn);
  control.textContent=label;
  return control;
}
function showMember(member,type){
  const agent=type==="agent";
  showPanel(plan.name,(member?"Edit ":"Add ")+(agent?"agent":"human"),agent?"Describe the assignment. This does not authorize tool access.":"Add a person who can own tasks or supervise agents.",palette[0][0]);
  const {field,finish}=editor();
  const inputs={};
  inputs.name=field("Name","text",member?.name??"",{required:true,max:100});
  inputs.role=field("Role","text",member?.role??"",{max:120});
  if(agent){
    for(const [key,label] of [["skills","Skills"],["connectors","Connectors"],["context","Context references"],["permissions","Permissions and approval rules"]])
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
function drawTeam(){
  const root=get("team");
  const expanded=new Set([...root.querySelectorAll("details[open]")].map(el=>el.dataset.name));
  root.replaceChildren();
  add(root,"div","caption",plan.name);
  add(root,"h2","","Team");
  const controls=add(root,"div","controls");
  action(controls,"Add human",()=>showMember(null,"human"),"primary");
  action(controls,"Add agent",()=>showMember(null,"agent"),"secondary");
  add(root,"p","helper","Assignments describe responsibility. Agents need a connected host to run.");
  const members=new Map(plan.team.map(m=>[m.name,m]));
  for(const task of tasks)for(const name of task.assignee.split(",").map(v=>v.trim()))
    if(!members.has(name))members.set(name,{name,type:"unlinked"});
  for(const m of members.values()){
    const list=memberTasks(plan,m.name);
    const row=add(root,"details","member");
    row.dataset.name=m.name;
    row.open=expanded.has(m.name);
    const head=add(row,"summary");
    add(head,"small","caption",m.type==="unlinked"?"Task":m.type);
    const title=add(head,"span");
    add(title,"b","",m.name||"Unassigned");
    if(m.role)add(title,"small","",m.role);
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
  if(plan.objective)add(intro,"p","",plan.objective);
  action(intro,"Edit brief",()=>showProject(),"textAction");
  action(intro,"Customize tabs",customizeTabs);
  const progress=add(hero,"div");
  const done=tasks.filter(t=>t.status==="Done").length;
  add(progress,"h2","completion",done+" of "+tasks.length+" tasks complete");
  const bar=add(progress,"progress");
  bar.max=Math.max(tasks.length,1);bar.value=done;bar.setAttribute("aria-label","Completed tasks");
  const next=tasks.filter(t=>!["Done","Blocked"].includes(t.status)&&t.needs.every(id=>tasks.some(d=>d.id===id&&d.status==="Done"))).sort((a,b)=>a.start.localeCompare(b.start))[0];
  if(next)action(progress,"Next · "+next.name+" →",()=>showTask(next));
  else if(tasks.length>done)add(progress,"p","","Check blocked tasks and dependencies.");
  drawMetrics(root);
  if(shared&&plan.type==="campaign"&&document.body.dataset.materials){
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
  add(details,"h3","",plan.type==="campaign"?"Audience and approach":"Scope and approach");
  add(details,"p","",plan.strategy||"Add your approach in the brief.");
  if(plan.target){add(details,"h3","","Success measure");add(details,"p","",plan.target)}
  drawLinks(details);
  const group=add(body,"div");
  add(group,"h3","","Team");
  for(const m of plan.team)action(group,m.name+" · "+m.type+" · "+memberTasks(plan,m.name).length,()=>selectSection("team"),"workLink");
  action(group,plan.team.length?"Manage team →":"Build your team →",()=>selectSection("team"));
}
function exportPlan(){
  const id=plan.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,64).replace(/^-|-$/g,"")||"plan";
  const link=add(document.body,"a");
  link.href=URL.createObjectURL(new Blob([encodePlan(plan,id)],{type:"application/json"}));
  link.download=id+".rudi.json";
  link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

// These views use the same record validation as the CLI and MCP.
const filters=new Map();
function namedLink(root,label,url){
  if(!url)return;
  const a=add(root,"a","textAction",label+" ↗");
  a.href=url;a.target="_blank";a.rel="noopener noreferrer";
}
const fieldNames={
  name:"Name",company:"Company",opening:"Job opening",profile:"Profile URL",jobUrl:"Job URL",tools:"Software",
  priority:"Priority /100",wave:"Wave",stage:"Stage",nextAction:"Next action",followUp:"Follow-up date",
  prospectId:"Recipient",connection:"LinkedIn invitation",followup:"LinkedIn follow-up",subject:"Email subject",
  criteria:"Acceptance criteria",due:"Due date",link:"Output URL",email:"Email",role:"Role",notes:"Notes",status:"Status",owner:"Owner"
};
function recordForm(type,old,seed={}){
  const values={...seed,...old};
  showPanel(plan.name,(old?"Edit ":"Add ")+type,type==="sequence"?"Drafts only. Review before sending.":"",palette[0][0]);
  const {field,finish}=editor();
  const inputs={};
  const options=items=>items.map(x=>[x,x]);
  const choices={stage:options(stages),status:options(deliveryStates),
    owner:[["","Unassigned"],...options(plan.team.map(m=>m.name))]};
  if(type==="sequence")choices.prospectId=[["","Reusable template"],...plan.prospects.map(p=>[p.id,p.name+" · "+p.company])];
  for(const key of recordFields[type]){
    const long=["notes","criteria","connection","followup"].includes(key)||(key==="email"&&type==="sequence");
    const kind=choices[key]?"select":long?"textarea":["due","followUp"].includes(key)?"date":key==="email"?"email":"text";
    const label=type==="sequence"&&key==="email"?"Email body":fieldNames[key];
    inputs[key]=field(label,kind,values[key]||choices[key]?.[0][0]||"",{
      choices:choices[key],max:5000,required:["name","company"].includes(key),
      wide:long||["link","nextAction","subject","prospectId"].includes(key)
    });
    if(kind==="date"){inputs[key].removeAttribute("min");inputs[key].removeAttribute("max")}
    if(long)inputs[key].rows=4;
  }
  if(type==="sequence"&&values.prospectId){
    const recipient=plan.prospects.find(p=>p.id===values.prospectId);
    if(recipient?.stage==="Do not contact")add(content,"p","warning","Do not contact this person.");
  }
  if(old&&type==="prospect"){
    namedLink(content,"Profile",old.profile);namedLink(content,"Job",old.jobUrl);
    for(const event of [...old.history].reverse())add(content,"p","editInfo",event.at.slice(0,10)+" · "+event.from+" → "+event.to);
  }
  finish("Save "+type,()=>{
    const data=Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value]));
    if(old)data.id=old.id;
    const next=editRecord(plan,type,data);
    if(!old)filters.delete(section);
    commit(next);
  });
}
function metricStrip(root,pairs){
  const strip=add(root,"div","metrics");
  for(const [label,value] of pairs){
    const item=add(strip,"div");
    add(item,"b","",String(value));add(item,"small","",label);
  }
}
function drawMetrics(root){
  const a=analytics(plan);
  metricStrip(root,plan.type==="campaign"?
    [["Prospects",a.prospects],["Companies",a.companies],["With drafts",a.withDrafts],["Sequences",a.sequences]]:
    [["Deliverables",a.total],["In review",a.states["In review"]],["Accepted",a.states.Accepted],["Blocked",a.states.Blocked]]);
}
function drawActivity(root){
  const area=add(root,"div","activeWork");
  const ordered=tasks.slice().sort((a,b)=>a.end.localeCompare(b.end));
  add(area,"h3","","Work in progress and blockers");
  add(area,"p","helper","Based on saved task status. Refresh to see updates from other editors.");
  function entries(list,empty){
    if(!list.length)add(area,"p","helper",empty);
    for(const t of list){
      const owner=t.assignee||"Unassigned";
      const row=button(area,"activityRow",[t.name,owner,t.status,rangeLabel(t)].join(", "),()=>showTask(t));
      const title=add(row,"span");
      add(title,"b","",t.name);
      const parent=t.parentId ? tasks.find(task=>task.id===t.parentId) : null;
      add(title,"small","",parent?t.group+" · "+parent.name:t.group);
      add(row,"span","",owner);
      add(row,"span","",t.status);
      add(row,"span","",rangeLabel(t));
    }
  }
  entries(ordered.filter(t=>t.status==="In progress"||t.status==="Blocked"),"No work marked in progress or blocked.");
  add(area,"h3","","Open milestones");
  entries(ordered.filter(t=>t.kind==="decision"&&t.status!=="Done"),"No open milestones.");
}
function drawAnalytics(root){
  drawMetrics(root);
  const data=analytics(plan);
  add(root,"p","helper",plan.type==="campaign"?"Current stage per person. Drafts do not count as sent messages.":"Current status of each output and task.");
  const columns=add(root,"div","brief");
  const groups=plan.type==="campaign"?[["Current pipeline",data.stages],["Prospects by wave",data.waves]]:[["Deliverable status",data.states]];
  groups.push(["Task status",data.tasks]);
  for(const [label,group] of groups){
    const col=add(columns,"div");
    add(col,"h3","",label);
    const total=Object.values(group).reduce((a,b)=>a+b,0);
    for(const [k,v] of Object.entries(group)){
      const row=add(col,"div","metricRow");
      add(row,"span","",k||"No wave");
      const bar=add(row,"progress");
      bar.max=total||1;bar.value=v;bar.setAttribute("aria-label",k||"No wave");
      add(row,"b","",String(v));
    }
  }
  drawActivity(root);
}
function recordView(key){
  const root=get("records");
  root.replaceChildren();
  add(root,"div","caption",plan.name);
  const top=add(root,"div","recordTop");
  add(top,"h2","",get(key+"Tab").textContent);
  if(key==="library")return drawLibrary(root,top);
  if(key==="analytics")return drawAnalytics(root);
  if(key.startsWith("custom-"))return drawTabItems(root,top,plan.tabs.find(tab=>tab.id===key));
  const type=key==="pipeline"?"prospect":key.slice(0,-1);
  const items=plan[type+"s"];
  action(top,"Add "+type,()=>recordForm(type),"primary");
  const people=new Map(plan.prospects?.map(p=>[p.id,p]));
  const state=filters.get(key)||{query:"",filter:"",wave:"",page:0};
  filters.set(key,state);
  if(key==="pipeline"){
    const totals=analytics(plan).stages;
    const strip=add(root,"div","stageBar");
    for(const stage of stages){
      const btn=action(strip,stage+" · "+totals[stage],()=>{
        state.filter=state.filter===stage?"":stage;state.page=0;recordView(key);
      },"stageChoice");
      btn.setAttribute("aria-pressed",String(stage===state.filter));
    }
  }
  const controls=add(root,"div","filters");
  const search=add(controls,"input");
  search.type="search";search.placeholder=type==="prospect"?"Name, company, role or software":"Search "+key;
  search.setAttribute("aria-label","Search "+key);search.value=state.query;
  search.oninput=()=>{state.query=search.value;state.page=0;refresh()};
  function filter(label,values,field){
    const select=add(controls,"select");
    select.setAttribute("aria-label",label);
    add(select,"option","",label).value="";
    for(const v of values)add(select,"option","",v).value=v;
    select.value=state[field];
    select.onchange=()=>{state[field]=select.value;state.page=0;recordView(key)};
  }
  if(type==="prospect"){
    filter("All stages",stages,"filter");
    filter("All waves",new Set(items.map(p=>p.wave).filter(Boolean)),"wave");
  }else if(type==="deliverable")filter("All statuses",deliveryStates,"filter");
  const count=add(controls,"small");
  const list=add(root,"div","recordList");
  function refresh(){
    const query=state.query.trim().toLowerCase();
    const matches=items.filter(row=>{
      const p=people.get(row.prospectId);
      if(state.filter&&state.filter!==(row.stage||row.status))return false;
      if(state.wave&&row.wave!==state.wave)return false;
      return !query||[...Object.values(row),p?.name,p?.company].join(" ").toLowerCase().includes(query);
    });
    const size=25;
    state.page=Math.max(0,Math.min(state.page,Math.ceil(matches.length/size)-1));
    const offset=state.page*size;
    count.textContent=matches.length?(offset+1)+"–"+Math.min(offset+size,matches.length)+" of "+matches.length:"0 results";
    list.replaceChildren();
    if(!matches.length)add(list,"p","helper",items.length?"No matches. Change your filters.":"Add your first "+type+" to get started.");
    for(const row of matches.slice(offset,offset+size)){
      const person=people.get(row.prospectId);
      const line=add(list,"div","recordLine");
      const edit=action(line,"",()=>recordForm(type,row),"recordMain");
      const title=add(edit,"span");
      add(title,"b","",row.name);
      const sub=type==="prospect"?row.company+" · "+(row.role||row.opening):
        type==="sequence"?(person?person.name+" · "+person.company:"Reusable template"):row.owner||"Unassigned";
      add(title,"small","",sub);
      if(type==="prospect"){
        add(edit,"span","",key==="pipeline"?[row.nextAction||"No next action",row.followUp].filter(Boolean).join(" · "):row.opening||row.wave);
        add(edit,"small","",key==="pipeline"?row.owner||"Unassigned":row.priority||"—");
        if(key==="pipeline"){
          const stage=add(line,"select");
          stage.setAttribute("aria-label","Stage for "+row.name);
          for(const s of stages)add(stage,"option","",s).value=s;
          stage.value=row.stage;
          stage.onchange=()=>commit(editRecord(plan,"prospect",{id:row.id,stage:stage.value}));
        }else{
          add(edit,"small","",row.stage);
          if(!viewKeys().includes("sequences"))continue;
          const drafts=plan.sequences.filter(s=>s.prospectId===row.id);
          action(line,drafts.length?"View drafts":"Draft sequence",()=>{
            if(drafts.length===1)return recordForm("sequence",drafts[0]);
            if(!drafts.length)return recordForm("sequence",null,{name:row.name+" outreach",prospectId:row.id});
            filters.set("sequences",{query:row.name,filter:"",wave:"",page:0});selectSection("sequences");
          });
        }
      }else if(type==="sequence"){
        add(edit,"span","previewText",row.connection||row.followup||row.subject||row.email);
        add(edit,"small","",person?.stage==="Do not contact"?"Do not contact":"Draft");
      }else{
        add(edit,"span","",row.due||"No due date");
        add(edit,"small","",row.status);
        namedLink(line,"Open",row.link);
      }
    }
    if(matches.length>size){
      const pager=add(list,"div","controls");
      for(const [name,delta] of [["Previous",-1],["Next",1]]){
        const control=action(pager,name,()=>{state.page+=delta;refresh();controls.scrollIntoView({block:"start"})});
        control.disabled=state.page+delta<0||(state.page+delta)*size>=matches.length;
      }
    }
  }
  refresh();
}

const shared=location.protocol==="http:"&&location.hostname==="127.0.0.1"&&location.pathname.startsWith("/plan/");
let revision,failed=false,pending=Promise.resolve();
function saveShared(snapshot){
  unsaved=true;
  storageMessage("Saving shared plan…");
  pending=pending.then(async()=>{
    if(failed)return;
    const res=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision,plan:snapshot})});
    if(!res.ok)throw Error("Not saved");
    revision=(await res.json()).revision;
    if(snapshot===plan){unsaved=false;storageMessage("Shared plan saved · Refresh to see agent edits.");notice("Saved to workspace",true)}
  }).catch(()=>{
    failed=true;
    storageMessage("Shared plan changed or disconnected. Save a copy before reloading.",true);
    notice("Changes are local only. Save a copy.");
  });
}
if(openPlan())render();
