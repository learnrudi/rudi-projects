function renderTaskCompletion(){
  if(tabLevel("list")!=="edit")return;
  const parents=subtaskProgress(plan.tasks);
  const completed=new Set(plan.tasks.filter(t=>t.status==="Done").map(t=>t.id));
  for(const task of tasks){
    const done=task.status==="Done";
    // An earlier week can show completed work as it looked before completion.
    if(task.kind!=="work"||parents.has(task.id)||(!done&&completed.has(task.id)))continue;
    const {row}=rows.get(task.id);
    const label=(done?"Reopen ":"Complete ")+task.name;
    const toggle=button(row,"taskComplete",label,event=>{
      event.stopPropagation();
      if(section!=="list"||tabLevel("list")!=="edit"||rows.get(task.id)?.row!==row)return;
      try{
        applyEdit(task,done?{status:task.lastOpen||"Planned"}:{status:"Done",lastOpen:task.status});
      }catch(error){
        notice(error.message);
        return;
      }
      const next=rows.get(task.id)?.row.querySelector(".taskComplete");
      (next?.getClientRects().length?next:workFilters.clear).focus({preventScroll:true});
    });
    toggle.title=label;
    toggle.setAttribute("role","checkbox");
    toggle.setAttribute("aria-checked",String(done));
    row.prepend(toggle);
  }
}
