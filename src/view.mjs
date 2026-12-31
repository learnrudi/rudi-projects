plan=emptyPlan("Untitled project",todayISO.slice(0,7));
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
  // Only the gallery has a reset command. Reuse the store's stale-tab guard.
  const reset=action(get("moreActions").querySelector(".commands"),"Reset this example",()=>{
    if(!confirm("Restore the original "+initiativeName(type)+" example? This replaces your edits to this example in this browser."))return;
    if(storeForPage&&!storeForPage.save(validatePlan(sample))){
      storageMessage("Could not reset. Save a copy and reload before trying again.",true);
      return;
    }
    unsaved=false;
    location.reload();
  },"resetExample");
  controlIcon(reset,"reset");
  get("backToExamples").href="?draft="+crypto.randomUUID();
  nav.querySelector('a[href="?example='+type+'"]').setAttribute("aria-current","page");
  return "example-"+type+"-v1";
}
let storeForPage;
let lastUndo;
let hideNotice;
let unsaved=false;
const localNote="Browser only · More → Save copy";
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
  if (raw!=="null"&&(cloudflareProject||!location.search.startsWith("?draft="))) {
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
    const role=document.body.dataset.projectRole??"owner";
    if(cloudflareProject&&role!=="owner"){
      const visible=document.body.dataset.visibleTabs?.split(" ");
      previewSession={hosted:true,access:{role,visible}};
      const first=document.body.dataset.openFirst;
      taskLayout=first==="board"||!workViews().includes("list")?"board":"list";
      if(first)section=grantKey(first);
    }
    if(permissionPreview){
      const role=document.body.dataset.previewRole;
      const scope=role==="manager"?"Manager · Initiative settings and assigned views":role==="contributor"?"Contributor · Schedule edits":"Viewer";
      storageMessage(permissionPreview+" preview · Read only · "+scope+" · Close this tab to return to permissions.");
      return true;
    }
    storageMessage(cloudflareProject?"Private project · Cloudflare Access · "+(role==="manager"?"Initiative manager":projectRoles[role]):"Shared plan · Refresh to see AI teammate edits.");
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
const listedFile=item=>!!item.digest&&!item.storedBytes;
// A hosted page lists its small files without their contents. Load them together for a copy
// or a size check. Leave out any that can't load, so a copy never waits on one.
async function listedContents(items){
  const found=new Map();
  if(!items.some(listedFile))return found;
  try{
    const response=await fetch(onlineFileURL(),{mode:"same-origin",credentials:"same-origin",cache:"no-store",
      redirect:"error",signal:AbortSignal.timeout(60000)});
    if(response.ok)for(const {digest,data} of (await response.json()).files)found.set(digest,data);
  }catch{
    // Offline, signed out or too slow. The caller decides what to do without them.
  }
  return found;
}
// Portable copies hold the small files. Files too large to embed, and any that can't be
// loaded now, become authenticated links.
async function portableSnapshot(current=plan){
  if(!current.library?.items.some(item=>item.digest))return {copy:current,linked:0};
  if(current.library.items.some(listedFile))notice("Preparing your copy…");
  const contents=await listedContents(current.library.items);
  let linked=0;
  const items=current.library.items.map(item=>{
    if(!item.digest)return item;
    const {storedBytes,filename,digest,...fields}=item;
    if(!storedBytes&&contents.has(digest))return {...fields,filename,data:contents.get(digest)};
    if(!storedBytes)linked++;
    return {...fields,url:onlineFileURL(item)};
  });
  return {copy:{...current,library:{...current.library,items}},linked};
}
function copyWarning(message){
  if(shared&&saveProblem){
    showSaveProblem();
    get("storageNote").prepend(message+" ");
  }else storageMessage(message,true);
}
function reportLinked(count){
  if(count)copyWarning("Your copy has every edit, but "+(count===1?"1 file":count+" files")+
    " couldn’t be loaded and will open as a link after sign-in.");
}
async function saveCopy() {
  try {
    const {copy,linked}=await portableSnapshot();
    const snapshot=encodePlan(copy,crypto.randomUUID());
    delete template.querySelector("body").dataset.projectHost;
    delete template.querySelector("body").dataset.projectRole;
    delete template.querySelector("body").dataset.permissions;
    template.querySelector("#baseline").textContent=snapshot;
    const file=new Blob(["<!doctype html>\n",template.outerHTML],{type:"text/html;charset=utf-8"});
    const url=URL.createObjectURL(file);
    const link=add(document.body,"a");
    link.href=url;
    link.download=(copy.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") || "rudi-project")+"-"+todayISO+".html";
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    notice("Check Downloads for your editable copy.");
    reportLinked(linked);
  } catch {
    copyWarning("The download could not start. Keep this tab open and try Save copy again.");
  }
}

function commit(next,undo=false,workflow=false) {
  if (JSON.stringify(plan)===JSON.stringify(next)) return;
  if(previewSession&&!isManager()&&tabLevel(section)!=="edit")throw Error("This tab is view only.");
  if(previewSession&&!previewSession.hosted){
    plan=next;
    render();
    return;
  }
  const before=plan;
  lastUndo=undo||workflow ? null : ()=>restorePlan(before);
  plan=next;
  if(shared){
    render();saveShared(next);return;
  }
  unsaved=!storeForPage?.save(plan);
  render();
  storageMessage(unsaved?"Storage unavailable or another tab made changes. Use More → Save copy before closing.":localNote,unsaved);
  notice(unsaved?"Use More → Save copy to keep edits":undo?"Undone · Saved in this browser":"Saved in this browser",!undo&&!workflow);
}
function applyEdit(t,changes) {
  if(changes.status==="Done"&&t.status!=="Done")changes.completedOn=completionDate(t);
  const base=editableWeek();
  commit(updateTask(base,{...base.tasks.find(item=>item.id===t.id),...changes}));
}
// Both views and the blank canvas edit the same project object.
function editor(parent=content,dialog=panel) {
  const form=add(parent,"form","editor");
  const info=add(form,"div","editInfo");
  info.setAttribute("aria-live","polite");
  function field(label,type,value,options={},container=form) {
    const wrap=drawerField(container,label,options.wide);
    const el=add(wrap,["select","textarea"].includes(type)?type:"input");
    if(el.tagName==="INPUT") el.type=type;
    if(options.choices) for (const [key,text] of options.choices) add(el,"option","",text).value=key;
    if(options.suggestions?.length) {
      const list=add(wrap,"datalist");
      list.id=(dialog===panel?"options-":"document-options-")+form.elements.length;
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
    const actions=drawerActions(form,"Cancel",dialog);
    add(actions,"button","saveEdit",text).type="submit";
    let busy=false;
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if(busy)return;
      busy=true;
      form.setAttribute("aria-busy","true");
      try {
        const saving=save(event.submitter);
        if(saving instanceof Promise){
          if(form.classList.contains("taskEditor"))form.inert=true;
          await saving;
        }
        if(form.isConnected)dialog.close();
      } catch (error) {
        info.classList.add("warning");
        info.textContent=error.message;
        // On short screens the message can sit below the fold or behind the save bar.
        info.scrollIntoView({block:"center"});
      } finally {
        busy=false;
        form.inert=false;
        form.removeAttribute("aria-busy");
      }
    });
  }
  return {form,field,finish};
}
function briefDates(form,month,end,automatic){
  month.min="1900-01";
  month.max="2099-12";
  end.max="2100-02-28";
  const info=add(form,"div","briefDateHelp");
  const note=add(info,"span");
  note.id="finishHint";
  end.setAttribute("aria-describedby",note.id);
  const reset=action(info,"Use three months",()=>{automatic=true;refresh()});
  // Changing min while someone types resets the date field and drops digits.
  function limit(){
    end.min=month.value?month.value+"-01":"";
    refresh();
  }
  function refresh(){
    if(automatic)end.value=month.value&&month.validity.valid?bounds({month:month.value})[1]:"";
    reset.hidden=automatic;
    note.textContent=automatic?"The default schedule covers three calendar months.":"Custom finish date";
  }
  month.oninput=limit;
  end.oninput=()=>{
    if(!end.value)return;
    automatic=false;
    refresh();
  };
  end.onchange=()=>{
    if(!end.value&&!end.validity.badInput){automatic=true;refresh()}
  };
  limit();
  return ()=>{
    if(automatic)return;
    if(!end.value)throw Error("Choose a project finish or select Use three months.");
    return end.value;
  };
}
function showProject(type=plan.type) {
  const creating=pristinePlan();
  const label=initiativeTitle(type);
  showPanel("RUDI Workspace",label+" brief",type==="role"?"Organize sections by responsibility. Choose a week to see past work.":"",palette[0][0]);
  const {form,field,finish}=editor();
  form.classList.add("briefEditor");
  const title=field(label+" name","text",creating?"":plan.name,{max:90,wide:true,required:true});
  const month=field("Starting month","month",plan.month,{required:true});
  const finishDate=type==="role"?()=>undefined:briefDates(form,month,field("Project finish","date",plan.endDate??""),!plan.endDate);
  const domain=field("Domain","text",creating?"":plan.domain??"",{max:80});
  const choices=[["deliverables","Deliverables"],["deliverables,outreach","Deliverables and outreach"]];
  if(type!=="role")choices.push(["outreach","Outreach"]);
  const current=creating?"deliverables":capabilitiesFor(plan).join(",");
  const tools=field("Plan tools","select",current,{choices});
  if(isManager())tools.disabled=domain.disabled=true;
  const paragraph=(name,value)=>field(name,"textarea",value,{wide:true,max:600});
  const objective=paragraph("Objective",plan.objective);
  const strategy=type==="role"?field("Job description","textarea",plan.strategy,{wide:true,max:5000}):paragraph(type==="campaign"?"Audience and approach":"Scope and approach",plan.strategy);
  const target=paragraph("Success measure",plan.target);
  // Project briefs store each paragraph as a single text field.
  const text=input=>input.value.replace(/[\r\n\t]+/g," ");
  finish(creating?"Create "+initiativeName(type):"Save brief",()=>{
    if(title.value.trim()==="Untitled project")throw Error("Choose another name.");
    if(creating)section="overview";
    const source=creating?createPlan(title.value,month.value,type):plan;
    const configured=tools.value===capabilitiesFor(source).join(",")?source:withCapabilities(source,tools.value.split(","));
    commit(validatePlan({...configured,type,name:title.value,month:month.value,domain:domain.value,
      endDate:finishDate(),
      objective:text(objective),strategy:type==="role"?strategy.value:text(strategy),target:text(target)}));
  });
  if(creating)title.focus();
}
function showSection(previous) {
  showPanel(plan.name,previous?"Rename section":"Add section","",palette[0][0]);
  const {field,finish}=editor();
  const label=field("Section name","text",previous||"",{max:60,required:true,wide:true});
  label.placeholder=plan.type==="role"?"e.g. Manage the inbox":"e.g. Research";
  finish(previous?"Rename section":"Add section",()=>{
    const next=editSection(plan,label.value,previous);
    if(previous)folded.delete(previous);
    if(previous&&libraryState.folder==="s:"+previous)libraryState.folder="s:"+label.value.trim();
    const name=label.value.trim();
    if(activePhase&&(!previous||previous===activePhase))activePhase=name;
    folded.delete(name);
    if(!isScheduleTab(section))section=scheduleTab(true);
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
  if(filterDates()){
    const {rangeStart,rangeEnd}=timeChart.dataset;
    if(rangeStart<=to&&rangeEnd>=from){
      const start=rangeStart<from?from:rangeStart;
      return {start,end:[addDays(start,4),rangeEnd,to].sort()[0]};
    }
  }
  const members=tasks.filter(task=>task.group===group);
  const firstDay=members.length ? members.map(task=>task.start).sort()[0] : from;
  const lastDay=members.length ? members.map(task=>task.end).sort().at(-1) : to;
  const day=todayISO<firstDay || todayISO>lastDay ? firstDay : todayISO;
  return {start:day,end:iso(Math.min(Date.parse(day)+4*DAY,Date.parse(lastDay)))};
}
function parentStatusHint(progress){
  if(progress==="Done")return "All subtasks are done. Reopen one to resume work.";
  if(progress==="In progress")return "Some subtasks are done. This task stays in progress unless you mark it blocked.";
  return "The first completed subtask starts progress. The last one completes this task.";
}
function taskFields(form,creating){
  const details=add(form,"details","taskDetails");
  add(details,"summary","","Task details");
  const fields=add(details,"div","taskFields");
  details.open=creating;
  // Native validation must reveal required fields even when the group is closed.
  details.addEventListener("invalid",()=>{details.open=true},true);
  return {details,fields};
}

function taskDraft(form,documents,links,sources){
  // Compare the editable values, not clicks, searches or disclosure state.
  const controls=[...form.querySelectorAll("input,select,textarea")].filter(el=>!el.closest(".prerequisites"));
  function snapshot(){
    return JSON.stringify([links?.value(),sources.value(),controls.map(el=>el.type==="checkbox"?el.checked:el.value)]);
  }
  const initial=snapshot();
  return {
    dirty:()=>documents?.changed()||snapshot()!==initial,
    busy:()=>form.hasAttribute("aria-busy")
  };
}

function growNotes(notes){
  notes.parentElement.classList.add("taskNotes");
  notes.placeholder="Add notes…";
  if(CSS.supports("field-sizing","content"))return;
  // Fallback for browsers without native content-sized textareas.
  function fit(){
    notes.style.height="auto";
    notes.style.height=notes.scrollHeight+2+"px";
  }
  notes.addEventListener("input",fit);
  const resize=new ResizeObserver(()=>{
    if(!notes.isConnected)resize.disconnect();
    else fit();
  });
  resize.observe(notes.parentElement);
  fit();
}

function retirementDetails(root,record){
  add(root,"p","reviewText",record.reason);
  add(root,"small","","Retired by "+record.by+" · "+new Date(record.at).toLocaleString());
  const replacement=plan.tasks.find(t=>t.id===record.replacementId);
  if(replacement)action(root,"Replacement · "+replacement.name,()=>{
    if(leaveTask(true))showTask(replacement);
  },"workLink");
  if(record.restoredAt)add(root,"p","","Restored · "+new Date(record.restoredAt).toLocaleString());
}
function retirementHistory(root,t){
  if(!t.retirementHistory)return;
  const history=add(root,"details","discussion");
  add(history,"summary","","Retirement history");
  for(const entry of t.retirementHistory)retirementDetails(history,entry);
}
function showRetiredTasks(){
  if(!isScheduleTab(section)||tabLevel(section)==="hidden")return;
  showPanel(plan.name,"Retired tasks","These tasks are excluded from active work and progress.",palette[0][0]);
  const search=add(content,"input","taskDocSearch");
  search.type="search";
  search.placeholder="Search retired tasks";
  search.setAttribute("aria-label",search.placeholder);
  const list=add(content,"div","retiredList");
  function refresh(){
    list.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const t of plan.tasks){
      if(!t.retired||![t.name,t.group,t.retired.reason].some(value=>value.toLowerCase().includes(query)))continue;
      const row=button(list,"workLink",t.name,()=>showTask(t));
      add(row,"strong","",t.name);
      add(row,"small","",t.group+" · "+t.retired.reason);
    }
    if(!list.childElementCount)add(list,"p","","No matching retired tasks.");
  }
  search.oninput=refresh;
  refresh();
  search.focus();
}
function retiredTask(t){
  previewTask(t);
  const box=add(content,"section","retirementInfo");
  content.querySelector(".subhead").after(box);
  add(box,"h3","","Retired");
  retirementDetails(box,t.retired);
  retirementHistory(content,t);
  if(isScheduleTab(section))action(content,"Back to retired tasks",showRetiredTasks);
  if(previewSession&&(!isScheduleTab(section)||tabLevel(section)!=="edit"||previewSession.hosted&&t.hiddenPrerequisites))return;
  const {finish}=editor();
  finish("Restore task",()=>commit(changeRetirement(plan,t.id,{restore:true}),false,true),
    "Restore to "+t.status+" with the original dates and assignment.");
}
function retireTask(base,t){
  if(!leaveTask(true))return;
  showPanel(plan.name,"Retire task",t.name,palette[0][0],t.id);
  panel.classList.add("taskReview");
  const blockers=retirementBlockers(base.tasks,t.id);
  if(blockers.length){
    add(content,"p","","Move or retire these subtasks, or change their dependencies first.");
    for(const other of blockers){
      const label=other.parentId===t.id?"Subtask":"Depends on this task";
      action(content,label+" · "+other.name,()=>showTask(other),"workLink");
    }
    action(content,"Back to task",()=>showTask(t));
    return;
  }
  add(content,"p","","Keep the task, comments and files in history. Other projects that depend on it will stay on hold until reviewed.");
  if(t.cadence)add(content,"p","","Existing repeats are separate tasks. Retiring the original stops it from generating new dates.");
  if(t.needs.length||hasPrerequisites(t))add(content,"p","","This task’s own prerequisites will be kept.");
  const {form,field,finish}=editor();
  const reason=field("Reason","text","",{max:600,wide:true,required:true});
  const by=field("Retired by","text","",{max:100,wide:true,required:true});
  by.placeholder="Your name";
  const replacement=field("Replacement task (optional)","select","",{wide:true,choices:[
    ["","No replacement"],...base.tasks.filter(other=>!other.retired&&other.id!==t.id).map(other=>[other.id,other.group+" · "+other.name])
  ]});
  taskReview={dirty:()=>!!(reason.value||by.value||replacement.value),busy:()=>form.hasAttribute("aria-busy")};
  finish("Retire task",()=>{
    const next=changeRetirement(base,t.id,{retireReason:reason.value,retiredBy:by.value,replacementId:replacement.value||undefined});
    commit(next,false,true);
  },"Find it again under Filter by status → Show retired.");
  reason.focus();
}

function showTask(item,owner="",group="",parent=null,seed=null) {
  if(item?.retired)return retiredTask(item);
  if(item&&previewSession&&(!isScheduleTab(section)||tabLevel(section)!=="edit"))
    return previewTask(item);
  const base=editableWeek();
  if(item)item=base.tasks.find(value=>value.id===item.id);
  const t=item || {id:crypto.randomUUID(),name:"",assignee:owner,group,
    kind:"work",lead:"",notes:"",status:statuses[0],...(parent ? {parentId:parent.id,start:parent.start,end:parent.end} : suggestedDates(group)),needs:[],...seed};
  if(!item&&!parent&&isFiltered())t.assignee=owner||workFilters.Assignee.value.trim();
  const actionName=t.parentId?"Add subtask":seed?.kind==="meeting"?"Add meeting":seed?.kind==="decision"?"Add milestone":"Add task";
  const parentName=base.tasks.find(other=>other.id===t.parentId)?.name;
  const context=[parentName?"Subtask of "+parentName:t.group,t.status,rangeLabel(t)].filter(Boolean).join(" · ");
  showPanel(plan.name,item?t.name:actionName,item?context:get("period").textContent,palette[0][0],t.id);
  panel.classList.add("taskReview");
  const {form,field:mainField,finish}=editor();
  form.classList.add("taskEditor");
  const {details,fields}=taskFields(form,!item);
  const field=(label,type,value,options)=>mainField(label,type,value,options,fields);
  const {title,kind}=taskIdentityFields(field,t);
  title.placeholder="What needs to happen?";
  let datesEdited=!!seed;
  const parentChoice=t.parentId ? field("Parent task","select",t.parentId,{choices:[
    ["","Top level in "+t.group],
    ...base.tasks.filter(p=>!p.retired&&p.kind==="work"&&!p.parentId&&p.group===t.group).map(p=>[p.id,p.name])
  ]}) : null;
  const readPhase=parentChoice ? ()=>t.group : phaseField(field,t.group,phase=>{
    if (item || datesEdited) return;
    const dates=suggestedDates(phase);
    start.value=dates.start;
    end.value=dates.end;
    syncDates();
  });
  const person=field("Assigned to","text",t.assignee,{max:120,wide:true,
    suggestions:[...plan.team.map(m=>m.name),...tasks.flatMap(v=>v.assignee.split(",").map(s=>s.trim()).filter(Boolean))]});
  person.placeholder="Names, comma-separated";
  const {start,end}=taskDateFields(field,t);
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
  const progress=subtaskProgress(base.tasks).get(t.id);
  if(progress){
    status.disabled=progress==="Done";
    for(const option of status.options)option.disabled=!!parentStatusError(progress,option.value);
    add(status.parentElement,"small","parentHint",parentStatusHint(progress));
  }
  const readResult=progress?()=>({}):completionFields(field,t,status);
  const repeat=t.parentId||progress?null:repeatPicker(field,t);
  const planning=add(form,"div","taskPlanning");
  const priority=mainField("Priority","select",t.priority??"Normal",{choices:taskPriorities.map(p=>[p,p])},planning);
  if(item&&!(previewSession?.hosted&&t.hiddenPrerequisites)){
    const retire=action(planning,"Retire task",()=>retireTask(base,t));
    retire.setAttribute("aria-haspopup","dialog");
  }
  const notes=mainField("Notes","textarea",t.notes,{max:2000,wide:true});
  // A textarea normalizes CRLF. Preserve imported text on unrelated edits.
  const initialNotes=notes.value;
  growNotes(notes);
  const sourceArea=add(form,"section","taskSources");
  // Keep optional sources reachable in Task details without expanding an empty row.
  if(!showSourceColumn()&&!t.sources&&!t.sourceLabels&&!sourceDocumentNames().has(t.id))fields.append(sourceArea);
  const documents=taskResources(form,t,notes,tabLevel("library")==="edit");
  const sources=taskSources(sourceArea,t,documents,true);
  const options=[];
  const keep=new Set([...tasks.map(other=>other.id),...t.needs]);
  const others=base.tasks.filter(v=>v.id!==t.id&&keep.has(v.id));
  const crossing=canReadProjects()&&!t.cadence||hasPrerequisites(t)||hasPrerequisites(base.tasks.find(p=>p.id===t.parentId));
  let links=null;
  if (others.length||crossing) {
    const area=add(fields,"details","dependencies");
    const summary=add(area,"summary");
    const list=add(area,"div","choices");
    const count=()=>{summary.textContent="Depends on ("+(options.filter(c=>c.checked).length+(links?.count()??0))+")";};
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
    if(crossing){
      links=prerequisiteField(area,t,start,count);
      links.draw();
    }
    count();
  }
  const thread=add(form,"details","discussion");
  thread.open=!!t.comments?.length;
  add(thread,"summary","","Comments ("+(t.comments?.length??0)+")");
  for(const comment of t.comments??[]){
    add(thread,"small","",new Date(comment.at).toLocaleString());
    add(thread,"p","",comment.text);
  }
  const comment=mainField("Add a comment","textarea","",{max:2000,wide:true});
  thread.append(comment.parentElement);
  retirementHistory(form,t);
  if(item)form.append(details);
  reviewTask(t,taskDraft(form,documents,links,sources));
  const conflicts=scheduleIssues(t);
  finish(item?"Save changes":actionName,submitter=>{
    const task={...t,...readResult(),priority:priority.value,name:title.value,group:readPhase(),assignee:person.value,kind:kind.value,
      start:start.value,end:end.value,status:status.value,notes:notes.value===initialNotes?t.notes:notes.value,
      needs:options.filter(c=>c.checked).map(c=>c.value),...links?.value()};
    if(comment.value.trim())task.comments=[...(t.comments??[]),{text:comment.value.trim(),at:new Date().toISOString()}];
    Object.assign(task,sources.value());
    if(parentChoice)task.parentId=parentChoice.value;
    const savedPlan=updateTask(base,task);
    const attached=documents?documents.apply(savedPlan):savedPlan;
    const next=repeat?.value?validatePlan(scheduleSeries(attached,"tasks",task.id,repeat.value)):attached;
    const check=canReadProjects()&&planHasPrerequisites(next);
    if(check||documents?.pending())return (async()=>{
      if(check)await checkPrerequisites(next);
      if(documents?.pending())await documents.upload();
      if(panel.open&&form.isConnected)complete(task,next,submitter);
    })();
    complete(task,next,submitter);
  },conflicts.length?"Check dates against "+conflicts.map(v=>v.name).join(", ")+".":"");
  function complete(task,next,submitter){
    if(chosenWeek && task.start!==t.start && (task.start>addDays(chosenWeek,6)||task.end<chosenWeek))chosenWeek=monday(task.start);
    closedSections().delete(task.group.trim());
    if(task.parentId)openBranches().add(task.parentId);
    if(activePhase&&isScheduleTab(section))activePhase=task.group.trim();
    if(section==="calendar")calendarState.day=task.start;
    commit(next);
    rows.get(task.id)?.row.scrollIntoView({block:"nearest"});
    if(submitter?.classList.contains("addSubtask")){
      const saved=next.tasks.find(other=>other.id===task.id);
      queueMicrotask(()=>showTask(null,saved.assignee,saved.group,saved));
    }
  }
  if(item&&!(previewSession?.hosted&&t.hiddenPrerequisites)){
    let asking=false;
    const remove=action(form.querySelector(".editActions"),"Delete",async()=>{
      if(asking||form.hasAttribute("aria-busy"))return;
      asking=true;
      let next,limit;
      try{
        next=removeTask(base,t.id);
        limit=await undoLimit(next);
      }catch(error){
        const info=form.querySelector(".editInfo");
        info.classList.add("warning");
        info.textContent=error.message;
        return;
      }finally{asking=false}
      if(!panel.open||!form.isConnected||
        !confirm("Delete “"+t.name+"” and its comments? Subtasks will stay as separate tasks. Links to this task will be removed. To keep its history, cancel and choose Retire task."+limit))return;
      commit(next);
      panel.close();
    },"deleteTask");
    remove.setAttribute("aria-label","Delete task");
  }
  if(item && !t.parentId && t.kind==="work" && isScheduleTab(section)){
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
    if (tabLevel("gantt")!=="edit"||!event.isPrimary || event.button!==0 || drag) return;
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
    else positionBar(parts,t);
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
// Put schedule creation next to the timeline controls on a narrow phone.
function renderEditorControls(pristine,phases){
  get("chart").classList.toggle("rolePlan",plan.type==="role");
  drawWeekPicker();
  drawTaskSources();
  get("empty").hidden=Boolean(phases.length);
  if(gallery)gallery.hidden=!pristine||shared;
  get("welcome").textContent=pristine?(gallery?"Where people and AI teammates get work done.":"What are you planning?"):"Add your first task";
  get("intro").textContent=pristine?"Choose a starting point. Add your team and set the timeline.":
    "Add a section in the toolbar or name one when you add the first task.";
  get("startProject").textContent=pristine?"New project":"Add task";
  get("startProject").onclick=pristine?()=>showProject("project"):()=>showTask();
  drawProgress();
}
// The footer counts signs that a folded section hides.
function drawProgress(){
  const assigned=tasks.filter(t=>t.assignee).length;
  const done=tasks.filter(t=>t.status==="Done").length;
  const issues=tasks.filter(t=>scheduleIssues(t).length).length;
  get("progress").textContent=assigned+" of "+tasks.length+" assigned · "+done+" done"+(issues?" · "+issues+" with date conflicts":"")+
    (heldRows?" · "+heldRows+" on hold":"");
}
function editorControls(start){
  placeWeekPicker();
  get("startCampaign").hidden=!start;
  const canWrite=tabLevel(section)==="edit";
  const work=!start&&isScheduleTab(section)&&canWrite;
  const chart=get("chart");
  chart.classList.toggle("viewOnly",!canWrite);
  get("startProject").hidden=!start&&!canWrite;
  get("projectSettings").disabled=!!previewSession&&!(isManager()&&tabLevel("overview")==="edit");
  more.hidden=start||!!previewSession;
  if(previewSession&&!canWrite)get("hint").textContent="View only";
  get("workActions").hidden=!work;
  get("addTask").hidden=!work;
  get("addSection").hidden=!work;
  get("accessSettings").hidden=start||!!previewSession&&!isManager();
  get("accessSettings").title=overviewType()+" settings";
  get("accessSettings").setAttribute("aria-label",overviewType()+" settings");
  get("startRole").hidden=!start;
  get("progress").hidden=start;
  get("newPlan").hidden=start||!!shared;
  get("exportPlan").hidden=start;
  get("saveCopy").hidden=start;
  get("print").hidden=start;
  onlineControls(start);
}
get("projectSettings").onclick=()=>showProject();
get("startCampaign").onclick=()=>showProject("campaign");
get("startRole").onclick=()=>showProject("role");
if(gallery)get("newPlan").textContent="New or explore examples";
get("newPlan").onclick=()=>{const link=new URL(location.href);link.search="?draft="+crypto.randomUUID();window.open(link,"_blank","noopener")};
get("exportPlan").onclick=exportPlan;
get("customizeTabs").onclick=customizeTabs;
get("workspaceSettings").onclick=workspaceSettings;
const createMenu=get("createMenu");
const moreAdd=get("addSection");
for(const [name,kind] of [["Add section",null],["Add milestone","decision"],["Add meeting","meeting"]]){
  action(createMenu,name,()=>{
    createMenu.hidePopover();
    if(!isScheduleTab(section)||tabLevel(section)!=="edit")return;
    if(!kind)return showSection();
    const {start}=suggestedDates(activePhase);
    showTask(null,"",activePhase,null,{kind,start,end:start});
  });
}
createMenu.ontoggle=()=>{
  if(!createMenu.matches(":popover-open"))return;
  const box=moreAdd.getBoundingClientRect();
  createMenu.style.top=Math.max(4,Math.min(innerHeight-createMenu.offsetHeight-4,box.bottom+4))+"px";
  createMenu.style.left=Math.max(4,box.right-createMenu.offsetWidth)+"px";
  createMenu.firstElementChild.focus();
};
get("addTask").addEventListener("click",()=>{
  const date=section==="calendar"&&calendarState.day;
  showTask(null,"",isScheduleTab(section)?activePhase:"",null,date?{start:date,end:date}:null);
});
get("saveCopy").addEventListener("click",saveCopy);
get("undo").addEventListener("click",()=>lastUndo?.());
window.addEventListener("beforeunload",event=>{
  if (unsaved||panel.open&&taskReview?.dirty()) { event.preventDefault(); event.returnValue=true; }
});
const more = get("moreActions");
for(const [id,icon] of Object.entries({workspaceSettings:"settings",customizeTabs:"tabs",saveCopy:"copy",exportPlan:"export",print:"print",newPlan:"plus"})){
  controlIcon(get(id),icon);
}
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
  showPanel(plan.name,(member?"Edit ":"Add ")+(agent?"AI teammate":"person"),agent?"Choose skills and data context for this teammate. Manage connectors in "+overviewType()+" settings.":"Add a person who can own tasks or supervise AI teammates.",palette[0][0]);
  if(!agent&&!member&&viewerPermissions?.addHuman)return viewerPermissions.addHuman();
  const {form,field,finish}=editor();
  const inputs={};
  inputs.name=field("Name","text",member?.name??"",{required:true,max:100});
  inputs.role=field("Role","text",member?.role??"",{max:120,
    suggestions:[...new Set(["Owner","Project lead","Contributor","Reviewer","Approver",...plan.team.map(m=>m.role).filter(Boolean)])]});
  inputs.teamGroup=field("Team group","text",member?.teamGroup??"",{
    max:80,wide:true,suggestions:plan.team.map(m=>m.teamGroup).filter(Boolean)
  });
  inputs.teamGroup.placeholder="Optional · Choose a group or enter a new one";
  inputs.responsibilities=field("Responsibilities","textarea",member?.responsibilities??"",{wide:true,max:600});
  inputs.responsibilities.placeholder="Optional details for this initiative";
  if(viewerPermissions&&member&&!agent){
    const note=add(content,"div","editInfo");
    inputs.name.oninput=()=>{note.textContent=inputs.name.value.trim()!==member.name?
      "Renaming clears this profile’s sign-in link. The email keeps its access. Link it again under Permissions.":""};
  }
  if(agent){
    for(const key of ["skills","context"])inputs[key]=assignmentPicker(form,key,member?.[key]??"");
    inputs.permissions=field("Permissions and approval rules","text",member?.permissions??"",{wide:true,max:600});
    const humans=plan.team.filter(m=>m.type==="human").map(m=>[m.name,m.name]);
    inputs.supervisor=field("Supervisor","select",member?.supervisor??"",{choices:[["","Unassigned"],...humans],wide:true});
  }
  finish("Save member",()=>{
    const next={...member,type};
    for(const [key,el] of Object.entries(inputs))next[key]=el.value;
    const updated=putMember(plan,next,member?.name);
    if(memberView)memberView.name=next.name.trim();
    commit(updated);
    if(member&&!agent&&next.name.trim()!==member.name)viewerPermissions?.refresh();
  },agent?"RUDI Router refers to skills available on the connected host. Labels do not grant access.":"");
  inputs.name.focus();
}
async function exportPlan(){
  const {copy,linked}=await portableSnapshot();
  const id=copy.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,64).replace(/^-|-$/g,"")||"plan";
  const link=add(document.body,"a");
  link.href=URL.createObjectURL(new Blob([encodePlan(copy,id)],{type:"application/json"}));
  link.download=id+".rudi.json";
  link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  reportLinked(linked);
}

function localOptions(task,field){
  if(field==="status"){
    const progress=subtaskProgress(plan.tasks).get(task.id);
    return {
      assigned:[{id:task.status,name:task.status}],
      options:()=>statuses.filter(value=>value!==task.status).map(value=>({
        id:value,name:value,disabled:!!parentStatusError(progress,value)
      })),
      hint:progress?parentStatusHint(progress):"",
      save:(_,status)=>applyEdit(task,{status})
    };
  }
  const owners=peopleFor(task);
  const candidates=plan.team.filter(member=>!owners.includes(member.name));
  return {
    assigned:owners.map(name=>({id:name,name})),
    options:()=>[{id:"",name:"Unassigned"},...candidates.map(member=>({...member,id:member.name}))],
    save(from,to){
      const names=from?owners.map(name=>name===from?to:name):[...owners,to];
      applyEdit(task,{assignee:names.filter(Boolean).join(", ")});
    }
  };
}
