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
  return keys;
}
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
  if(!workViews().includes("calendar"))return;
  const calendar=action(get("workspaceTabs"),"Calendar",()=>selectSection("calendar"),"");
  calendar.id="calendarTab";
  calendar.setAttribute("aria-controls","chart");
  get("listTab").after(calendar);
}
