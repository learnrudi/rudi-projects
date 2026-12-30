// Portal viewers only receive the reviewed projection. These are layout choices,
// never write capabilities. A board-only grant must not open the task list.
const chosenWeek=null;
let taskLayout="list";
function workViews(){
  const layouts=review.layouts??[];
  return review.tabs.tasks==="view"?["list",...layouts]:layouts;
}
function reviewedViews(data){
  const keys=navigation(data.tabs);
  const anchor=keys.findIndex(key=>key==="library");
  const add=[];
  if(workViews().includes("board")&&!keys.includes("list"))add.push("list");
  if(workViews().includes("calendar"))add.push("calendar");
  keys.splice(anchor<0?keys.length:anchor,0,...add);
  if(!data.order)return keys;
  const order=data.order.map(viewerKey);
  return keys.sort((a,b)=>order.indexOf(a)-order.indexOf(b));
}
const viewerKey=key=>["board","tasks"].includes(key)?"list":key;
function approvedCalendarEvents(){
  const query=workFilters.sections?.value.trim().toLowerCase();
  if(activePhase||workFilters.Assignee.value||workFilters.Status.value)return [];
  return (review.calendarEvents??[]).filter(event=>!query||event.title.toLowerCase().includes(query))
    .map(({date,title})=>({id:"meeting:"+date,start:date,end:date,name:title,kind:"meeting",group:"Meeting",needs:[]}));
}
function setupViewerLayouts(){
  if(!workViews().includes("list")&&workViews().includes("board")){
    taskLayout="board";
    get("listTab").textContent="Board";
  }
  if(review.openFirst==="board")taskLayout="board";
  if(workViews().includes("calendar")){
  const calendar=action(get("workspaceTabs"),"Calendar",()=>selectSection("calendar"),"");
  calendar.id="calendarTab";
  calendar.setAttribute("aria-controls","chart");
  get("listTab").after(calendar);
  }
  if(review.order)for(const key of viewKeys())get("workspaceTabs").append(get(key+"Tab"));
}

// Contributor edits carry no document, names, attachments or personal fields.
function editReviewedTask(task){
  const form=add(content,"form","reviewSchedule");
  const controls={};
  for(const [key,label] of [["status","Status"],["start","Start"],["end","End"]]){
    const field=add(form,"label","",label);
    const input=add(field,key==="status"?"select":"input");
    if(key==="status")for(const value of statuses)input.add(new Option(value,value));
    else input.type="date";
    input.value=task[key];
    input.required=true;
    controls[key]=input;
  }
  const warning=add(form,"p");
  warning.setAttribute("role","alert");
  const save=add(form,"button","saveEdit","Save changes");
  save.type="submit";
  let busy=false;
  const dirty=()=>Object.entries(controls).some(([key,input])=>input.value!==task[key]);
  form.oninput=()=>{save.disabled=busy||!dirty()};
  save.disabled=true;
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||!dirty())return;
    const {status,start,end}=controls;
    if(start.value>end.value){warning.textContent="End must be on or after Start.";return}
    busy=save.disabled=true;
    for(const input of Object.values(controls))input.disabled=true;
    try{
      const result=await fetch(location.pathname,{method:"POST",redirect:"error",mode:"same-origin",referrerPolicy:"strict-origin",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({revision:review.editRevision,id:task.id,
          status:status.value,start:start.value,end:end.value})});
      if(!result.ok||!(await result.json()).revision)throw Error();
      location.reload();
    }catch{
      busy=save.disabled=false;
      for(const input of Object.values(controls))input.disabled=false;
      warning.textContent="Couldn’t confirm this change. Check your dates and refresh to review the latest schedule.";
    }
  };
  return {dirty,busy:()=>busy};
}
