// Only the editor can use task reports, private assignments or editable deliverables.
function overviewReport(){
  // A selected week can depend on work completed outside that week.
  return taskReport(scopedPlan,new Date(),readPrerequisite,scopedPlan===plan?[]:plan.tasks);
}

function attentionItems(work,outputs){
  const active=new Set(work.filter(t=>t.status==="In progress"&&!t.waitingFor.length&&!unmetPrerequisites(t.prerequisites)).map(t=>t.id));
  const items=[];
  for(const task of work){
    let label;
    if(task.status==="Blocked")label="Blocked";
    else if(active.has(task.id))label="Active";
    else if(task.ready)label=task.kind==="decision"?"Decision":"Ready";
    else if(task.status!=="Done"&&unmetPrerequisites(task.prerequisites))label="Waiting";
    else if(task.status==="Planned"&&task.waitingFor.every(id=>active.has(id)))label="Waiting";
    if(label)items.push({label,name:task.name,priority:task.priority,owner:task.assignee,date:task.end,open:()=>openOverviewTask(task)});
  }
  for(const item of outputs){
    if(!["In review","Blocked"].includes(item.status))continue;
    const open=()=>tabLevel("deliverables")==="edit"?recordForm("deliverable",item):selectSection("deliverables");
    items.push({label:item.status,name:item.name,owner:item.owner,date:item.due,open});
  }
  return items;
}

function overviewManager(block){
  if(!previewSession)action(block.firstChild,"Task Manager",openManager,"overviewLink").setAttribute("aria-haspopup","dialog");
}

function overviewEditActions(area,resources){
  drawLinks(resources);
  viewAction(area,"Edit brief",()=>showProject(),"edit");
}
