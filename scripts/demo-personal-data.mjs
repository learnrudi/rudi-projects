// Both demo pages read the same browser-local records. Only the stable project
// ID enters the URL. A task with no project or a daily routine stays independent.
function personalPlan(name,month){
  const base=emptyPlan(name,month);
  for(const tab of base.tabs)tab.visible=tab.id==="library";
  return base;
}

function personalExamples(){
  const today=localDay();
  const schedule={...personalPlan("Italy trip",today.slice(0,7)),sections:["Travel","Itinerary"]};
  function sample(id,name,group,offset,length,status="Planned"){
    const start=addDays(today,offset);
    const detail={kind:"work",group,start,end:addDays(start,length),status,assignee:"",lead:"",needs:[],notes:""};
    return {id,kind:"task",name,project:"trip",detail,done:status==="Done"?"yes":null};
  }
  return [
    {id:"trip",kind:"project",name:"Italy trip",schedule},
    {id:"oil",kind:"task",name:"Schedule an oil change"},
    sample("flights","Compare flights to Rome","Travel",0,5,"In progress"),
    sample("stay","Book a place to stay","Travel",5,7),
    sample("route","Choose cities to visit","Itinerary",0,3,"Done"),
    sample("museums","Reserve museum tickets","Itinerary",12,5),
    {id:"walk",kind:"routine",name:"Take a 20-minute walk"},
    {id:"books",kind:"task",name:"Return library books",done:"yes"}
  ];
}
function personalRead(){
  const raw=localStorage.getItem("rudi-demo:personal:v1");
  let items;
  try{items=raw===null?personalExamples():JSON.parse(raw)}catch{items=null}
  if(!Array.isArray(items)||!items.every(item=>item&&["task","project","routine"].includes(item.kind)&&
    typeof item.name==="string"&&typeof item.id==="string")||
    new Set(items.map(item=>item.id)).size!==items.length)throw new DOMException("Invalid personal data","PersonalDataError");
  return {items,raw};
}
function personalWrite(raw,items){
  const key="rudi-demo:personal:v1";
  if(localStorage.getItem(key)!==raw)return null;
  const next=JSON.stringify(items);
  localStorage.setItem(key,next);
  return next;
}
function personalPath(id){
  return "/?personal="+encodeURIComponent(id);
}
// Older Personal titles can be longer than the Work editor's fields. Preserve
// the original text unless the user edits that field.
function personalTitle(name,max){
  return name.replace(/[\x00-\x1f]/g," ").slice(0,max).trim()||"Untitled";
}
function personalSchedule(items,project){
  const today=localDay();
  const name=personalTitle(project.name,90);
  const base=project.schedule??personalPlan(name,today.slice(0,7));
  const [start,end]=bounds(base);
  const day=today<start?start:today>end?end:today;
  const sections=base.sections?.length?base.sections:["Tasks"];
  const rows=items.filter(t=>t.kind==="task"&&t.project===project.id);
  const ids=new Set(rows.map(t=>t.id));
  const tasks=rows.map(row=>{
    const detail=row.detail??{kind:"work",status:"Planned",group:sections[0],
      start:day,end:day,notes:"",lead:"",assignee:"",needs:[]};
    const task={...detail,id:row.id,name:personalTitle(row.name,120),needs:detail.needs.filter(id=>ids.has(id))};
    if(!ids.has(task.parentId))delete task.parentId;
    // A task moved to a project with a different time window needs a valid date.
    if(task.start<start||task.end>end)task.start=task.end=day;
    if(row.done&&task.status!=="Done"){
      task.lastOpen=task.status;
      task.status="Done";
      task.completedOn=today;
    }else if(!row.done&&task.status==="Done")task.status=task.lastOpen||"Planned";
    return task;
  });
  return validatePlan({...base,name,sections,tasks,library:retainTaskLinks(base.library,tasks)});
}

// Keep schedule metadata on its project and task details on the original rows.
// A single compare-and-save covers the timeline, task list and dashboard counts.
function personalScheduledItems(items,project,source){
  const {tasks,name,...schedule}=source;
  const existing=new Map(items.map(row=>[row.id,row]));
  const keep=(row,text,max)=>row&&personalTitle(row.name,max)===text?row.name:text;
  const updated={...project,name:keep(project,name,90),schedule,custom:true};
  const rows=tasks.map(({id,name,...detail})=>{
    const row=existing.get(id);
    if(row&&(row.kind!=="task"||row.project!==project.id))throw Error("Conflicting task ID");
    return {id,kind:"task",name:keep(row,name,120),project:project.id,custom:true,
      done:detail.status==="Done"?"yes":null,detail};
  });
  return items.flatMap(row=>row===project?[updated,...rows]:row.project===project.id?[]:[row]);
}

function movePersonalTask(row,project){
  const next={...row,project};
  if(row.detail){
    const {parentId,needs,assignee,lead,group,...detail}=row.detail;
    next.detail={...detail,assignee:"",lead:"",group:"Tasks",needs:[]};
  }
  return next;
}
function syncPersonalDashboard(items){
  const updates=new Map();
  for(const project of items.filter(row=>row.kind==="project"&&row.schedule)){
    const plan=personalSchedule(items,project);
    for(const {id,name,...detail} of plan.tasks)updates.set(id,detail);
  }
  return items.map(item=>{
    const detail=updates.get(item.id);
    return detail?{...item,done:detail.status==="Done"?"yes":null,detail}:item;
  });
}
