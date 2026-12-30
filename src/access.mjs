const projectRoles={owner:"Project owner",contributor:"Contributor",viewer:"View only"};
// A hosted owner editor may register its own server-backed permissions panel.
// Portable profiles and their previews never act as sign-in grants.
let viewerPermissions=null;
const accessLabel=member=>viewerPermissions?viewerPermissions.summary(member):
  previewSession?.hosted?"Team profile":projectRoles[member.access?.role]??"No profile";
const accessHint="Team profiles are previews. They don’t change anyone’s sign-in or access to shared files.";
function settingsDraft(form){
  const controls=form.querySelectorAll("input,textarea,select,.assignmentBadge");
  return JSON.stringify([
    ...Array.from(controls,item=>[item.id,item.getAttribute("aria-label"),item.value,item.checked]),
    form.querySelector("#finishHint")?.textContent,
    form.querySelector(".brandSample img")?.src
  ]);
}

// Only sections opened from Settings return there. Direct shortcuts stay independent.
function settingsSection(event,open){
  const trigger=event.currentTarget.getAttribute("aria-label");
  const scroll=panel.scrollTop;
  const stop=open();
  const controller=new AbortController();
  const {signal}=controller;
  const form=content.querySelector("form");
  const before=form&&settingsDraft(form);
  if(form)taskReview={
    dirty:()=>settingsDraft(form)!==before,busy:()=>form.hasAttribute("aria-busy"),
    message:"Discard unsaved changes in "+get("detail-title").textContent+"?"
  };
  const head=get("eyebrow");
  head.replaceChildren();
  const back=action(head,overviewType()+" settings",()=>{if(leaveTask(true))returnToSettings()},"settingsBack");
  back.setAttribute("aria-label","Back to "+overviewType().toLowerCase()+" settings");
  back.focus({preventScroll:true});
  function dispose(){
    controller.abort();
    stop?.();
  }
  function returnToSettings(){
    dispose();
    projectAccessSettings();
    panel.scrollTop=scroll;
    Array.from(content.querySelectorAll("button")).find(item=>item.getAttribute("aria-label")===trigger)?.focus({preventScroll:true});
  }
  form?.querySelector(".cancel")?.addEventListener("click",event=>{
    event.stopImmediatePropagation();
    back.click();
  },{capture:true,signal});
  // Repeated Escape can produce a non-cancelable native dialog close.
  // Check now can also move focus to the body while its button is disabled.
  window.addEventListener("keydown",event=>{
    if(event.key!=="Escape"||event.defaultPrevented||event.isComposing||!panel.open||
      (event.target!==document.body&&!panel.contains(event.target)))return;
    event.preventDefault();
    if(!event.repeat)back.click();
  },{signal});
  panel.addEventListener("cancel",event=>{
    // The shared dialog handler has already checked for unsaved changes.
    if(event.defaultPrevented)return;
    event.preventDefault();
    returnToSettings();
  },{signal});
  panel.addEventListener("close",()=>{
    if(!panel.open||!back.isConnected)dispose();
  },{signal});
  // Reuse one same-document entry. A history traversal during dialog close
  // can abort an immediate reload or undo a newly saved tab selection.
  function remember(){
    if(history.state?.settingsReturn)return;
    try{history.pushState({...history.state,settingsReturn:true},"")}
    catch{ /* The visible Back control also works in restricted file previews. */ }
  }
  remember();
  window.addEventListener("popstate",()=>{
    if(!panel.open||!back.isConnected)return;
    if(leaveTask(true))returnToSettings();
    else remember();
  },{signal});
}

function isManager(){
  return previewSession?.hosted&&previewSession.access.role==="manager"&&!permissionPreview;
}
function projectAccessSettings(){
  const hint=viewerPermissions?"Choose Permissions to link a sign-in. Manage access by email shows all approved accounts.":accessHint;
  showPanel(plan.name,overviewType()+" settings","",palette[0][0]);
  const links=add(content,"div","settingsLinks");
  function link(label,description,open){
    const item=button(links,"",label,event=>settingsSection(event,open));
    add(item,"strong","",label);
    const detail=add(item,"small","",description);
    detail.id="settingsHint"+links.childElementCount;
    item.setAttribute("aria-describedby",detail.id);
  }
  if(!isManager()||tabLevel("overview")==="edit")link("Dates & brief","Schedule, objective and success measure",showProject);
  if(isManager()){
    link("Customize tabs","Reorder assigned views in this browser",managerTabs);
    if(!viewerPermissions)return;
  }else{
    link("Customize tabs","Show, reorder and choose the opening tab",customizeTabs);
  link("Branding","Name, logo and colors",workspaceSettings);
  link("Task Manager","Read-only report of progress, blockers and handoffs",openManager);
  connectionSummary(content,event=>settingsSection(event,connectionSettings));
  }
  add(content,"h3","","Team access");
  add(content,"p","helper",hint);
  const people=plan.team.filter(m=>m.type==="human");
  if(viewerPermissions)action(content,"Manage access by email",()=>viewerPermissions());
  if(!people.length&&!viewerPermissions)add(content,"p","helper","Add a person to configure project access.");
  for(const person of people){
    const row=add(content,"div","accessRow");
    const label=add(row,"span");
    add(label,"b","",person.name);
    add(label,"small","",accessLabel(person));
    if(person.access&&!viewerPermissions){
      const preview=action(row,"Preview",()=>startPreview(person));
      preview.setAttribute("aria-label","Preview as "+person.name);
    }
    const control=action(row,"Permissions",()=>memberSettings(person));
    control.setAttribute("aria-label","Permissions for "+person.name);
  }
  action(content,"Add person",()=>showMember(null,"human"));
}
function memberSettings(person){
  if(viewerPermissions)return viewerPermissions(person);
  showPanel("Project settings",person.name,accessHint,palette[0][0]);
  const {form,field,finish}=editor();
  const role=field("Project role","select",person.access?.role??"viewer",{choices:Object.entries(projectRoles),wide:true});
  const grid=add(form,"div","accessGrid");
  const choices=new Map();
  function populate(saved){
    grid.replaceChildren();
    choices.clear();
    for(const id of [...coreViews,"board","calendar",...optionalTabs().map(tab=>tab.id)]){
      const key=id==="list"?"tasks":id;
      const layout=key==="board"||key==="calendar";
      const title=layout?workLayouts[key]:get(id+"Tab").textContent;
      const line=add(grid,"label","accessRow");
      add(line,"span","",title);
      const menu=add(line,"select");
      menu.setAttribute("aria-label",title);
      const owner=role.value==="owner";
      if(!owner){
        add(menu,"option","","Hidden").value="hidden";
        add(menu,"option","","View only").value="view";
      }
      if(owner||role.value==="contributor"&&!layout)add(menu,"option","","Edit").value="edit";
      menu.disabled=owner;
      const write=owner||role.value==="contributor"&&!layout&&!["team","overview","analytics"].includes(key);
      menu.value=saved&&!owner?saved[key]??"hidden":write?"edit":layout?"hidden":"view";
      choices.set(key,menu);
    }
    tabVisibilityControls(grid);
  }
  populate(person.access?.tabs);
  role.onchange=()=>populate();
  finish("Save profile",()=>{
    const tabs=Object.fromEntries([...choices].map(([key,menu])=>[key,menu.value]));
    const access={role:role.value,tabs};
    commit(putMember(plan,{...person,access},person.name));
  },"Changing a role resets that member’s tab permissions. Hidden workspace tabs stay hidden.");
}
get("accessSettings").onclick=projectAccessSettings;

// Simulated access never changes the source plan or calls its write transport.
let previewSession=null;
function tabLevel(key){
  if(!previewSession||previewSession.access.role==="owner")return "edit";
  if(key==="list"&&(taskLayout==="board"||!workViews().includes("list"))&&workViews().includes("board"))key="board";
  return grantedLevel(key);
}
function grantedLevel(key){
  if(!previewSession||previewSession.access.role==="owner")return "edit";
  if(previewSession.hosted&&previewSession.access.visible&&!previewSession.access.visible.includes(key==="list"?"tasks":key))return "hidden";
  if(isManager())return ["gantt","list","board","calendar","team","overview","library"].includes(key)?"edit":"view";
  if(previewSession.hosted)return previewSession.access.role==="contributor"&&
    (["gantt","list"].includes(key)||key==="board"&&document.body.dataset.openFirst)?"edit":"view";
  return previewSession.access.tabs[key==="list"?"tasks":key]??"hidden";
}
function startPreview(person){
  const original=plan;
  const before=section,previousLayout=taskLayout;
  const {textContent, className}=get("storageNote");
  previewSession={access:person.access};
  plan=structuredClone(original);
  if(!viewKeys().length){
    previewSession=null;
    plan=original;
    add(content,"p","helper","No visible tabs for "+person.name+".");
    return;
  }
  taskLayout=workViews().includes("list")?"list":"board";
  panel.close();
  get("notice").hidden=true;
  const exit=action(get("accessSettings").parentNode,"Exit preview",()=>{
    exit.remove();
    previewSession=null;
    plan=original;
    section=before;
    taskLayout=previousLayout;
    get("storageNote").className=className;
    get("storageNote").textContent=textContent;
    render();
  },"exitPreview");
  storageMessage("Preview as "+person.name+" · Changes are discarded when you exit.");
  render();
}
function previewTask(t){
  showPanel(t.group,t.name,rangeLabel(t),palette[0][0],t.id);
  const parent=tasks.find(item=>item.id===t.parentId);
  add(content,"p","",[parent&&"Subtask of "+parent.name,t.status,t.assignee||"Unassigned"].filter(Boolean).join(" · "));
  if(onHold(t))add(content,"p","","Requirement in another project · Unavailable");
  panel.classList.add("taskReview");
  reviewTask(t);
  add(content,"h3","","Notes");
  add(content,"p","reviewText taskNotes",t.notes||"No notes yet.");
  const area=add(content,"section","taskSources");
  taskSources(area,t,taskResources(content,t,null,false),false);
  add(content,"h3","","Comments ("+(t.comments?.length??0)+")");
  for(const entry of t.comments??[]){
    add(content,"small","",new Date(entry.at).toLocaleString());
    add(content,"p","reviewText",entry.text);
  }
}
