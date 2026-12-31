function canManageRetirement(){
  return !previewSession||previewSession.access.role==="owner";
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
  if(!canManageRetirement()||!t.retirementHistory)return;
  const history=add(root,"details","discussion");
  add(history,"summary","","Retirement history");
  for(const entry of t.retirementHistory)retirementDetails(history,entry);
}
function showRetiredTasks(){
  if(!canManageRetirement()||!isScheduleTab(section)||tabLevel(section)==="hidden")return;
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
  if(!canManageRetirement())return;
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
  if(!canManageRetirement())return;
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

function taskDeleteAction(form,base,t){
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
