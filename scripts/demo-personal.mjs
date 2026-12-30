// Personal belongs to this browser. It is never a demo plan or an online draft.
function personalDashboard(){
  const key="rudi-demo:personal:v1";
  const examples=personalExamples();
  const today=()=>new Date().toDateString();
  const complete=item=>item.kind==="routine"?item.done===today():!!item.done;
  const doneValue=(item,done)=>done?(item.kind==="routine"?today():"yes"):null;
  const projectPath=group=>warning?"#projects/"+encodeURIComponent(group.id):personalPath(group.id)+"#gantt";
  const projects=()=>items.filter(item=>item.kind==="project");
  let items=[],snapshot,undo,warning="",view,project,filter;
  const drafts=new Map();
  function load(){
    try{
      const state=personalRead();
      items=state.items;
      snapshot=state.raw;
    }catch(error){
      warning=error.name==="PersonalDataError"?"Saved tasks could not be opened. Changes here are temporary and won’t replace them.":
        "Storage unavailable. Changes last only until you leave this page.";
    }
  }
  load();
  document.body.classList.add("dashboard","personal");
  const nav=node(document.body,"nav");
  nav.setAttribute("aria-label","Personal");
  root.before(nav);
  const tabs=new Map();
  for(const [id,label] of [["overview","Overview"],["tasks","My tasks"],["projects","Projects"],["routines","Routines"]])
    tabs.set(id,link(nav,label,"#"+id));
  const dialog=node(document.body,"dialog",undefined,"workspacePanel personalEditor");
  const alert=node(document.body,"div",undefined,"personalNotice");
  alert.setAttribute("role","status");
  root.after(alert);
  function save(next,description,restore=false){
    if(!warning){
      try{
        next=syncPersonalDashboard(next);
        const raw=personalWrite(snapshot,next);
        if(raw===null){
          alert.textContent="Personal tasks changed in another tab. Refresh before saving.";
          return false;
        }
        snapshot=raw;
      }catch{
        alert.textContent="Couldn’t save in this browser. Your previous tasks are unchanged.";
        return false;
      }
    }
    undo=restore?null:items;
    items=next;
    draw();
    alert.textContent=description;
    if(undo)button(alert,"Undo",()=>save(undo,"Undone",true));
    return true;
  }
  function change(item,values,label){
    const moved=Object.hasOwn(values,"project")&&item.project!==values.project;
    const prior=moved?movePersonalTask(item,values.project):item;
    return save(items.map(other=>other===item?{...prior,...values}:other),label);
  }
  function remove(ids,label){
    const next=items.filter(item=>!ids.has(item.id)).map(item=>ids.has(item.project)?movePersonalTask(item,null):item);
    return save(next,label);
  }
  function edit(item){
    dialog.replaceChildren();
    const head=node(dialog,"div",undefined,"blockTop");
    node(head,"span",item.kind==="project"?"Project details":item.kind==="routine"?"Routine details":"Task details");
    button(head,"Close",()=>dialog.close());
    node(dialog,"h2",item.name).id="personalEditTitle";
    dialog.setAttribute("aria-labelledby","personalEditTitle");
    const form=node(dialog,"form");
    const input=node(node(form,"label","Name"),"input");
    input.value=item.name;
    input.maxLength=160;
    input.required=true;
    let group,status;
    if(item.kind==="task"){
      group=node(node(form,"label","Project"),"select");
      group.add(new Option("No project",""));
      for(const entry of projects())group.add(new Option(entry.name,entry.id));
      group.value=item.project||"";
    }
    if(item.kind==="project")node(form,"p","Removing this project keeps its tasks in My tasks.");
    else{
      status=node(node(form,"label",item.kind==="routine"?"Today’s status":"Status"),"select");
      status.add(new Option("Open","open"));
      status.add(new Option("Done","done"));
      status.value=complete(item)?"done":"open";
      status.disabled=items.some(row=>row.detail?.parentId===item.id);
    }
    const actions=node(form,"div",undefined,"editActions personalActions");
    button(actions,"Remove",()=>{
      if(remove(new Set([item.id]),"Removed"))dialog.close();
      else messageInDialog();
    },"personalRemove");
    button(actions,"Cancel",()=>dialog.close());
    node(actions,"button","Save","primary").type="submit";
    form.onsubmit=event=>{
      event.preventDefault();
      const name=input.value.trim();
      if(!name)return input.focus();
      const patch={name,custom:true};
      if(group)patch.project=group.value||null;
      if(status)patch.done=doneValue(item,status.value==="done");
      if(change(item,patch,"Updated"))dialog.close();
      else messageInDialog();
    };
    function messageInDialog(){
      const error=form.querySelector("[role=alert]")||node(form,"p");
      error.setAttribute("role","alert");
      error.textContent=alert.textContent;
    }
    dialog.showModal();
    input.select();
  }
  function composer(parent,kind){
    const title=kind==="task"?"Add task":"Add "+kind;
    const hint=project?"Add a task to this project":{task:"Add a personal task",project:"New project name",routine:"New daily routine"}[kind];
    const form=node(parent,"form",undefined,"personalAdd");
    const input=node(form,"input");
    input.placeholder=hint;
    input.setAttribute("aria-label",hint);
    input.maxLength=160;
    input.autocomplete="off";
    input.required=true;
    const scope=project?.id||kind;
    input.value=drafts.get(scope)||"";
    input.oninput=()=>drafts.set(scope,input.value);
    const add=node(form,"button",title,view==="overview"?"":"primary");
    add.type="submit";
    form.onsubmit=event=>{
      event.preventDefault();
      const name=input.value.trim();
      if(!name)return input.focus();
      const item={id:crypto.randomUUID(),name,kind,project:project?.id};
      if(save([item,...items],kind==="task"?"Task added":kind==="project"?"Project added":"Daily routine added")){
        drafts.delete(scope);
        if(filter==="done"){
          history.replaceState(null,"","#"+view);
          draw();
        }
        const field=root.querySelector(".personalAdd input");
        field.value="";
        field.focus();
      }
    };
  }
  function row(list,item,preview=false){
    const line=node(list,"div",undefined,"personalRow "+(preview?"workLine":"planGrid personalTasks"));
    const done=complete(item);
    const toggle=button(line,"",()=>{
      if(change(item,{done:doneValue(item,!done)},done?"Reopened":"Completed")){
        const target=document.getElementById(toggle.id)??root.querySelector(".switchView [aria-current]");
        target?.focus({preventScroll:true});
      }
    },"taskComplete");
    const parent=items.some(other=>other.detail?.parentId===item.id);
    toggle.disabled=parent;
    toggle.id="personal-"+item.id;
    toggle.setAttribute("role","checkbox");
    toggle.setAttribute("aria-checked",String(done));
    toggle.title=parent?"Progress follows subtasks":(done?"Reopen ":"Complete ")+item.name;
    toggle.setAttribute("aria-label",toggle.title);
    const name=button(line,"",()=>edit(item),"personalName");
    name.setAttribute("aria-label",item.name);
    const group=projects().find(p=>p.id===item.project);
    const routine=item.kind==="routine";
    if(preview)lineText(name,item.name,routine?"Daily":group?.name||"Personal");
    else{
      name.textContent=item.name;
      if(group&&!project)link(line,group.name,projectPath(group),"personalSource");
      else{
        const source=node(line,"span",routine?"Daily":project?"Task":"—","personalSource");
        if(!routine&&!project)source.dataset.ungrouped="";
      }
    }
    node(line,"span",done?"Done":item.detail?.status||"Open","workEnd");
    if(!preview)node(line,"span","→","arrow").setAttribute("aria-hidden","true");
  }
  function projectRow(list,group,preview=false){
    const tasks=items.filter(item=>item.project===group.id);
    const done=tasks.filter(complete).length;
    const line=preview?link(list,"",projectPath(group),"workLine teamProgress"):
      node(list,"div",undefined,"planGrid planRow personalProjects");
    if(preview)lineText(line,group.name,countLabel(tasks.length-done,"open task"));
    else link(line,group.name,projectPath(group),"planName");
    planProgress(line,{scheduleVisible:true,total:tasks.length,done});
    if(!preview){
      const actions=node(line,"div",undefined,"personalProjectLinks");
      if(!warning)for(const label of ["Gantt","Tasks"]){
        const jump=link(actions,label,personalPath(group.id)+"#"+label.toLowerCase());
        jump.setAttribute("aria-label",label+" for "+group.name);
      }
      button(actions,"Edit",()=>edit(group),"personalEdit").setAttribute("aria-label","Edit "+group.name);
      node(line,"span","→","arrow").setAttribute("aria-hidden","true");
    }
  }
  function draw(){
    const [tab,id]=location.hash.slice(1).split("/");
    view=tabs.has(tab)?tab:"overview";
    project=view==="projects"?projects().find(item=>encodeURIComponent(item.id)===id):null;
    if(project&&!warning){
      location.replace(projectPath(project));
      return;
    }
    filter=view!=="projects"&&["open","done"].includes(id)?id:"";
    for(const [key,entry] of tabs){
      if(key===view)entry.setAttribute("aria-current","page");
      else entry.removeAttribute("aria-current");
    }
    const title=project?.name||tabs.get(view).textContent;
    document.title=title+" · Personal · RUDI Workspace";
    root.replaceChildren();
    node(root,"h1",title,project?"":"tabTitle");
    const groups=projects();
    const tasks=items.filter(item=>item.kind==="task");
    const routines=items.filter(item=>item.kind==="routine");
    const controls={complete,composer,row,projectRow,filter};
    if(view==="overview")personalOverview({...controls,tasks,routines,groups});
    else{
      const entries=project?tasks.filter(t=>t.project===project.id):
        view==="projects"?groups:view==="routines"?routines:items.filter(item=>item.kind!=="project");
      personalCollection({...controls,view,project,entries});
    }
    const note=node(root,"div",undefined,"countNote personalFoot");
    node(note,"span",warning||"Saved only in this browser. Anyone using this profile can see these tasks.");
    const sampleIds=new Set(examples.map(item=>item.id));
    const unchanged=items.filter(item=>sampleIds.has(item.id)&&!item.custom);
    if(unchanged.length)button(note,"Clear examples",()=>remove(new Set(unchanged.map(t=>t.id)),"Examples cleared"));
  }
  document.addEventListener("click",event=>{
    const menu=root.querySelector(".createMenu[open]");
    if(menu&&!menu.contains(event.target))menu.open=false;
  });
  window.addEventListener("hashchange",()=>{
    dialog.close();
    alert.replaceChildren();
    draw();
    window.scrollTo(0,0);
  });
  window.addEventListener("storage",event=>{
    if((event.key===key||event.key===null)&&!warning){
      dialog.close();
      load();
      undo=null;
      draw();
      alert.textContent="Updated from another tab.";
    }
  });
  let day=today();
  function refreshDay(){
    if(!document.hidden&&day!==today()){day=today();draw()}
  }
  document.addEventListener("visibilitychange",refreshDay);
  window.setInterval(refreshDay,60000);
  draw();
}
