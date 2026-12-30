// Personal belongs to this browser. It is never a demo plan or an online draft.
function personalDashboard(){
  const key="rudi-demo:personal:v1";
  const types=["task","project","routine"];
  const examples=[
    {id:"trip",kind:"project",name:"Italy trip"},
    {id:"oil",kind:"task",name:"Schedule an oil change"},
    {id:"flights",kind:"task",name:"Compare flights to Rome",project:"trip"},
    {id:"walk",kind:"routine",name:"Take a 20-minute walk"},
    {id:"books",kind:"task",name:"Return library books",done:"yes"}
  ];
  const today=()=>new Date().toDateString();
  const complete=item=>item.kind==="routine"?item.done===today():!!item.done;
  const projects=()=>items.filter(item=>item.kind==="project");
  let items=[],snapshot,undo,warning="",view,project;
  const drafts=new Map();
  function load(){
    let raw;
    try{
      raw=localStorage.getItem(key);
      const value=raw===null?examples:JSON.parse(raw);
      if(!Array.isArray(value)||!value.every(item=>item&&types.includes(item.kind)&&
        typeof item.name==="string"&&typeof item.id==="string")||
        new Set(value.map(item=>item.id)).size!==value.length)throw Error();
      items=value;
      snapshot=raw;
    }catch{
      warning=raw==null?"Storage unavailable. Changes last only until you leave this page.":
        "Saved tasks could not be opened. Changes here are temporary and won’t replace them.";
    }
  }
  load();
  document.body.classList.add("dashboard","personal");
  const nav=node(document.body,"nav");
  nav.setAttribute("aria-label","Personal");
  root.before(nav);
  const tabs=new Map();
  for(const [id,label] of [["tasks","My tasks"],["projects","Projects"],["routines","Routines"]])
    tabs.set(id,link(nav,label,"#"+id));
  const dialog=node(document.body,"dialog",undefined,"personalEditor");
  const alert=node(document.body,"div",undefined,"personalNotice");
  alert.setAttribute("role","status");
  root.after(alert);
  function save(next,description,restore=false){
    if(!warning){
      try{
        if(localStorage.getItem(key)!==snapshot){
          alert.textContent="Personal tasks changed in another tab. Refresh before saving.";
          return false;
        }
        const raw=JSON.stringify(next);
        localStorage.setItem(key,raw);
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
    return save(items.map(other=>other===item?{...item,...values}:other),label);
  }
  function remove(ids,label){
    const next=items.filter(item=>!ids.has(item.id)).map(item=>ids.has(item.project)?{...item,project:null}:item);
    return save(next,label);
  }
  function edit(item){
    dialog.replaceChildren();
    const heading=node(dialog,"h2","Edit "+item.kind);
    heading.id="personalEditTitle";
    dialog.setAttribute("aria-labelledby",heading.id);
    const form=node(dialog,"form");
    const input=node(form,"input");
    input.setAttribute("aria-label","Name");
    input.value=item.name;
    input.maxLength=160;
    input.required=true;
    let group;
    if(item.kind==="task"){
      group=node(form,"select");
      group.setAttribute("aria-label","Project");
      group.add(new Option("No project",""));
      for(const entry of projects())group.add(new Option(entry.name,entry.id));
      group.value=item.project||"";
    }
    if(item.kind==="project")node(form,"p","Removing this project keeps its tasks in My tasks.");
    const actions=node(form,"div",undefined,"personalActions");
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
      if(change(item,{name,project:group?.value||null,custom:true},"Updated"))dialog.close();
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
  function composer(kind){
    const title=kind==="task"?"Add task":"Add "+kind;
    const hint=project?"Add a task to this project":{task:"Add a personal task",project:"New project name",routine:"New daily routine"}[kind];
    const form=node(root,"form",undefined,"personalAdd");
    const input=node(form,"input");
    input.placeholder=hint;
    input.setAttribute("aria-label",hint);
    input.maxLength=160;
    input.autocomplete="off";
    input.required=true;
    const scope=project?.id||kind;
    input.value=drafts.get(scope)||"";
    input.oninput=()=>drafts.set(scope,input.value);
    const add=node(form,"button",title,"primary");
    add.type="submit";
    form.onsubmit=event=>{
      event.preventDefault();
      const name=input.value.trim();
      if(!name)return input.focus();
      const item={id:crypto.randomUUID(),name,kind,project:project?.id};
      if(save([item,...items],kind==="task"?"Task added":kind==="project"?"Project added":"Daily routine added")){
        drafts.delete(scope);
        const field=root.querySelector(".personalAdd input");
        field.value="";
        field.focus();
      }
    };
  }
  function row(list,item){
    const line=node(list,"li",undefined,"personalRow");
    const done=complete(item);
    const toggle=button(line,"",()=>{
      const value=done?null:item.kind==="routine"?today():"yes";
      if(change(item,{done:value},done?"Reopened":"Completed")){
        document.getElementById(toggle.id)?.focus({preventScroll:true});
      }
    },"taskComplete");
    toggle.id="personal-"+item.id;
    toggle.setAttribute("role","checkbox");
    toggle.setAttribute("aria-checked",String(done));
    toggle.title=(done?"Reopen ":"Complete ")+item.name;
    toggle.setAttribute("aria-label",toggle.title);
    button(line,item.name,()=>edit(item),"personalName");
    const group=projects().find(p=>p.id===item.project);
    if(group&&!project)link(line,group.name,"#projects/"+encodeURIComponent(group.id),"personalSource");
    if(item.kind==="routine")node(line,"span","Daily","personalSource");
  }
  function taskList(tasks){
    const open=tasks.filter(item=>!complete(item));
    const done=tasks.filter(complete);
    if(!tasks.length){
      node(root,"p",view==="routines"?"Daily routines appear in My tasks and start fresh each day.":"No tasks yet.","personalEmpty");
      return;
    }
    for(const [title,group] of [["Open",open],["Completed",done]]){
      if(!group.length)continue;
      const heading=node(root,"h2",title,"personalHeading");
      node(heading,"span",group.length);
      const list=node(root,"ul",undefined,"personalRows");
      for(const item of group)row(list,item);
    }
  }
  function projectList(){
    if(!projects().length)node(root,"p","Projects group related tasks. You can also add tasks directly in My tasks.","personalEmpty");
    const list=node(root,"ul",undefined,"personalRows");
    for(const group of projects()){
      const line=node(list,"li",undefined,"personalRow");
      link(line,group.name,"#projects/"+encodeURIComponent(group.id),"personalName");
      const tasks=items.filter(item=>item.project===group.id);
      node(line,"span",tasks.filter(complete).length+" of "+tasks.length+" done","personalSource");
      button(line,"Edit",()=>edit(group),"personalEdit").setAttribute("aria-label","Edit "+group.name);
    }
  }
  function draw(){
    const [tab,id]=location.hash.slice(1).split("/");
    view=tabs.has(tab)?tab:"tasks";
    project=view==="projects"?projects().find(item=>encodeURIComponent(item.id)===id):null;
    for(const [key,entry] of tabs){
      if(key===view)entry.setAttribute("aria-current","page");
      else entry.removeAttribute("aria-current");
    }
    document.title=(project?.name||tabs.get(view).textContent)+" · Personal · RUDI Workspace";
    root.replaceChildren();
    node(root,"h1",project?.name||tabs.get(view).textContent,project?"":"tabTitle");
    composer(project?"task":{tasks:"task",projects:"project",routines:"routine"}[view]);
    if(view==="projects"&&!project)projectList();
    else taskList(items.filter(t=>project?t.project===project.id:view==="routines"?t.kind==="routine":t.kind!=="project"));
    const note=node(root,"div",undefined,"personalFoot");
    node(note,"span",warning||"Saved only in this browser. Anyone using this profile can see these tasks.");
    const sampleIds=new Set(examples.map(item=>item.id));
    const unchanged=items.filter(item=>sampleIds.has(item.id)&&!item.custom);
    if(unchanged.length)button(note,"Clear examples",()=>remove(new Set(unchanged.map(t=>t.id)),"Examples cleared"));
  }
  window.addEventListener("hashchange",()=>{alert.replaceChildren();draw()});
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
