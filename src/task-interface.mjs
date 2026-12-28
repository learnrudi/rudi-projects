// The host binds the current principal, tenant, workspace and project. No portable
// plan, policy flags, comment history or write credentials are embedded in the page.
async function requestTask(operation){
  const response=await fetch(location.pathname,{
    ...sameOriginPost,credentials:"same-origin",cache:"no-store",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(operation)
  });
  if(!response.ok)throw Error("Unavailable");
  return response.json();
}
const service=globalThis.rudiTaskHost??requestTask;
let current,serial=0;
const viewKeys=()=>navigation(current.tabs);
function allowed(result,mode="enforce"){
  return result?.version===1 && result.decision==="allow" && result.mode===mode &&
    result.reason==="allowed" && result.policyRevision===current.policyRevision;
}
function blockView(){
  ++serial;
  cancelSchedule();
  current=null;
  plan=null;
  tasks=[];
  rows.clear();
  if(panel.open)panel.close();
  content.replaceChildren();
  document.title="RUDI Workspace";
  document.body.replaceChildren();
  const message=add(document.body,"main","screen");
  add(message,"p","","Access or task data changed. Reload to check your access.");
  action(message,"Reload",()=>location.reload(),"primary");
}

function displayWorkspace(data){
  if(!Number.isSafeInteger(data?.policyRevision)||data.policyRevision<1||!navigation(data.tabs).length)
    throw Error("Unavailable");
  cancelSchedule();
  current=data;
  plan=data.plan;
  get("team").replaceChildren();
  get("overview").replaceChildren();
  get("records").replaceChildren();
  const chart=get("chart");
  const offset=[chart.scrollLeft,chart.scrollTop];
  render();
  chart.scrollTo(...offset);
  get("storageNote").textContent=data.label;
  const manage=get("projectAccess");
  manage.hidden=!data.accessList?.length||!tasks.length;
  manage.onclick=()=>accessPanel();
  const settings=get("accessSettings");
  settings.hidden=!data.teamPermissions||!data.accessList||!viewKeys().includes("team");
  if(!settings.hidden){
    settings.onclick=()=>hostSettings(data.accessList);
    return manageMembers(data.accessList);
  }
  if(!manage.hidden&&viewKeys().includes("team")){
    // Table order can differ from the plan, even before the first sort click.
    const allowedIds=new Set(data.accessList.map(person=>person.id));
    const people=new Map(plan.team.map(person=>[person.name,person]));
    for(const row of get("team").querySelectorAll(".member")){
      const person=people.get(row.dataset.name);
      if(!person||!allowedIds.has(person.id))continue;
      action(row.querySelector(".personName"),"Task access",()=>accessPanel(person.id))
        .setAttribute("aria-label","Task access for "+person.name);
    }
  }
}

function control(parent,label,type,text){
  const wrap=add(parent,"label","editField wide");
  add(wrap,"span","",label);
  const el=add(wrap,type==="date"?"input":type);
  el.setAttribute("aria-label",label);
  el.value=text??"";
  return el;
}
function choose(parent,label,items){
  const select=control(parent,label,"select");
  for(const item of items)add(select,"option","",item.name).value=item.id;
  return select;
}
function accessPanel(id){
  ++serial;
  const people=current.accessList.filter(p=>p.enabled!==false);
  showPanel(plan.name,"Project access","Permissions can differ by task.",palette[0][0]);
  const area=add(content,"div","editor taskEditor");
  const person=choose(area,"Team member",people);
  if(id)person.value=id;
  const task=choose(area,"Work item",tasks);
  const summary=add(area,"div","accessSummary");
  async function refresh(){
    const token=++serial;
    const user=people.find(p=>p.id===person.value);
    summary.replaceChildren();
    let rights;
    if(user.grants)rights=user.grants.find(r=>r.taskId===task.value);
    else{
      summary.textContent="Checking access…";
      try{
        rights=await service({action:"access",id:task.value,memberId:user.id,
          via:viewKeys().includes("list")?"tasks":"gantt",policyRevision:current.policyRevision});
      }catch{
        if(token===serial)summary.textContent="Access unavailable.";
        return;
      }
      if(token!==serial||!panel.open||rights?.taskId!==task.value)return;
      summary.replaceChildren();
    }
    if(!rights){add(summary,"p","","Access unavailable.");return}
    for(const [key,label] of [["task.comment.read","Read comments"],["task.comment.post","Post comments"],["task.reassign","Reassign work"]]){
      const line=add(summary,"p");
      add(line,"span","",label);
      add(line,"strong","",rights.actions.includes(key)?"Allowed":"Unavailable");
    }
    add(summary,"small","","Reassignment requires ownership or a current delegation from the project owner.");
    if(user.delegationLabel)add(summary,"small","",user.delegationLabel);
    if(user.preview===true||!user.grants)action(summary,"Preview as "+user.name,()=>{
      showTask(tasks.find(t=>t.id===task.value),user);
    });
  }
  person.onchange=task.onchange=refresh;
  refresh();
}

function handoff(area,detail){
  const pairs=detail.targets?.filter(pair=>allowed(pair.decision))??[];
  const assigned=detail.assignees;
  const box=add(area,"div","assignedLine");
  add(box,"span","","Assigned to");
  const names=assigned.map(a=>a.name).join(", ")||"Unassigned";
  const value=add(box,"strong","",names);
  if(!pairs.length)return ()=>null;
  const pending=add(box,"div","transfer");
  let selected=null;
  function clear(){
    selected=null;
    pending.replaceChildren();
    value.textContent=names;
    change.hidden=false;
    change.focus();
  }
  const change=action(box,"Reassign",()=>{
    change.hidden=true;
    const people=assigned.filter(p=>pairs.some(pair=>pair.fromId===p.id));
    if(!assigned.length)people.push({id:"",name:"Unassigned"});
    const from=choose(pending,"Replace",people);
    const to=choose(pending,"With",[]);
    function populate(){
      to.replaceChildren();
      for(const target of pairs.filter(p=>p.fromId===(from.value||null))){
        add(to,"option","",target.name).value=target.toId;
      }
    }
    from.onchange=populate;
    populate();
    from.focus();
    add(pending,"small","","This changes responsibility only. Other assignees stay on the task.");
    action(pending,"Confirm handoff",()=>{
      const pair=pairs.find(p=>p.fromId===(from.value||null)&&p.toId===to.value);
      if(!pair)return;
      selected={fromId:pair.fromId,toId:pair.toId};
      value.textContent=from.selectedOptions[0].textContent+" → "+pair.name;
      pending.replaceChildren();
      add(pending,"small","","Pending until you save changes.");
      action(pending,"Undo handoff",clear).focus();
    });
    action(pending,"Cancel handoff",clear);
  });
  return ()=>selected;
}

function comments(parent,d,mode,post){
  if(!allowed(d["task.comment.read"],mode))return;
  const group=add(parent,"details","discussion");
  add(group,"summary","","Internal comments");
  for(const item of d.comments){
    const row=add(group,"article");
    add(row,"strong","",item.author);
    const stamp=add(row,"time","",new Date(item.at).toLocaleString());
    stamp.dateTime=item.at;
    add(row,"p","",item.text);
  }
  if(!d.comments.length)add(group,"p","","No comments yet.");
  if(mode!=="enforce"||!allowed(d["task.comment.post"]))return;
  const input=control(group,"Add a comment","textarea");
  input.maxLength=2000;
  const send=action(group,"Post comment",()=>post(input.value.trim()));
  send.disabled=true;
  input.oninput=()=>{send.disabled=!input.value.trim()};
}

function drawDetails(t,d,request,preview,token){
  const mode=preview?"preview":"enforce";
  const decision=d["resource.read"];
  if(!allowed(decision,mode)||!decision.access?.actions.includes("resource.read")||d.id!==t.id||
    !Number.isSafeInteger(d.taskRevision)||d.taskRevision<1)throw Error("Unavailable");
  const access=decision.access;
  const editable=key=>!preview&&access.actions.includes("task.update")&&access.writableFields.includes(key);
  const changed=new Map();
  const area=add(content,"div","editor taskEditor");
  function field(label,key,type){
    if(!access.readableFields.includes(key))return;
    const el=key==="state"?choose(area,label,statuses.map(name=>({id:name,name}))):control(area,label,type);
    el.value=d.fields[key];
    if(type==="date")el.type="date";
    if(type==="date")el.parentElement.classList.remove("wide");
    if(key==="title")el.maxLength=240;
    if(key==="description")el.maxLength=6000;
    el.disabled=!editable(key);
    if(!el.disabled)changed.set(key,el);
  }
  field("Work item name","title","input");
  const assignment=handoff(area,preview?{assignees:d.assignees}:d);
  field("Status","state","select");
  field("Start date","start","date");
  field("Finish date","due","date");
  field("Notes","description","textarea");
  const base={id:t.id,via:request.via,taskRevision:d.taskRevision,policyRevision:current.policyRevision};
  const patch=()=>Object.fromEntries([...changed].filter(([key,el])=>el.value!==d.fields[key]).map(([key,el])=>[key,el.value]));
  let busy=false;
  async function submit(operation){
    if(busy||preview||token!==serial)return;
    busy=true;
    for(const el of area.querySelectorAll("button,input,select,textarea"))el.disabled=true;
    try{
      const response=await service({...base,...operation});
      if(token!==serial)return;
      if(!response?.saved)throw Error("Unavailable");
      displayWorkspace(response.workspace);
      panel.close();
      get("storageNote").textContent=operation.action==="task.comment.post"?"Comment posted.":"Changes saved.";
    }catch{if(token===serial)blockView()}
  }
  comments(area,d,mode,text=>{
    if(!text)return;
    if(assignment()||Object.keys(patch()).length){
      message.textContent="Your task changes are still pending. Clear the comment or undo the task changes before posting.";
      return;
    }
    submit({action:"task.comment.post",text});
  });
  const message=add(area,"div","editInfo");
  message.setAttribute("role","status");
  const buttons=add(area,"div","editActions");
  action(buttons,preview?"Back to access":"Close",()=>preview?accessPanel(preview.id):panel.close(),"cancel");
  if(changed.size||area.querySelector(".assignedLine button")){
    action(buttons,"Save changes",()=>{
      const changes=patch();
      const pair=assignment();
      if(area.querySelector(".discussion textarea")?.value.trim()){
        message.textContent="Post or clear your comment before saving task changes.";
        return;
      }
      if(!pair&&!Object.keys(changes).length){message.textContent="No changes to save.";return}
      submit(pair?{action:"task.reassign",assignment:pair,changes}:{action:"task.update",changes});
    },"saveEdit");
  }
}

async function showTask(t,preview=null){
  const token=++serial;

  const request={action:"details",id:t.id,policyRevision:current.policyRevision,
    via:section==="gantt"||!viewKeys().includes("list")?"gantt":"tasks",...(preview?{previewAs:preview.id}:{})};
  showPanel(plan.name,preview?"Preview as "+preview.name:"Task details",preview?"Read-only preview":t.group,palette[0][0],t.id);
  try{
    const d=await service(request);
    if(token!==serial||!panel.open)return;
    drawDetails(t,d,request,preview,token);
  }catch{
    if(token!==serial)return;
    if(!preview)return blockView();
    content.replaceChildren();
    add(content,"p","","Preview unavailable.");
    action(content,"Back to access",()=>accessPanel(preview.id));
  }
}
panel.addEventListener("close",()=>{
  if(panel.open)return;
  serial++;
  content.replaceChildren();

});
window.addEventListener("rudi-task-invalidated",blockView);
window.addEventListener("pagehide",blockView);
try{displayWorkspace(await service({action:"workspace"}))}
catch{blockView()}

// The same fresh, scoped decisions and revision checks as the full drawer.
async function hostedOptions(task,active){
  const token=++serial;
  const via=section==="gantt"?"gantt":"tasks";
  const base={id:task.id,via,policyRevision:current.policyRevision};
  const detail=await service({...base,action:"details"});
  if(!active()||token!==serial)return null;
  const read=detail?.["resource.read"];
  if(!allowed(read)||!read.access?.actions.includes("resource.read")||detail.id!==task.id||
    !Number.isSafeInteger(detail.taskRevision)||detail.taskRevision<1)throw Error("Unavailable");
  const pairs=(detail.targets??[]).filter(pair=>allowed(pair.decision));
  return {
    assigned:detail.assignees,
    options:from=>pairs.filter(p=>p.fromId===from).map(p=>{
      const member=plan.team.find(m=>m.id===p.toId);
      return {id:p.toId,name:p.name,type:member?.type??p.type};
    }),
    async save(fromId,toId){
      if(token!==serial||!pairs.some(p=>p.fromId===fromId&&p.toId===toId))throw Error("Unavailable");
      const saved=await service({...base,action:"task.reassign",taskRevision:detail.taskRevision,
        assignment:{fromId,toId},changes:{}});
      if(token!==serial)return;
      if(!saved?.saved)throw Error("Unavailable");
      displayWorkspace(saved.workspace);
      get("storageNote").textContent="Assignment saved.";
    }
  };
}
