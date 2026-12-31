// The board is a layout of Tasks. It uses the same filtered IDs, task editor,
// permissions and save path, with no independent card state or ordering.
let draggedCard=null;
const boardRoot=document.createElement("div");
boardRoot.className="taskBoard";
const boardTools=document.createElement("div");
boardTools.className="boardTop";
const layoutSwitch=document.createElement("div");
layoutSwitch.className="taskLayouts";
layoutSwitch.setAttribute("role","group");
layoutSwitch.setAttribute("aria-label","Task layout");
for(const [layout,label] of [["list","List"],["board","Board"]]){
  const control=action(layoutSwitch,label,()=>{
    if(!workViews().includes(layout)||!viewKeys().includes("list"))return;
    taskLayout=layout;
    selectSection("list");
    get("chart").scrollTo(0,0);
    control.focus({preventScroll:true});
  },"layoutChoice");
  control.dataset.layout=layout;
}
function boardVisible(){
  return section==="list"&&(taskLayout==="board"||!workViews().includes("list"))&&viewKeys().includes("list")&&workViews().includes("board");
}
function canMoveCard(){
  return editing&&boardVisible()&&tabLevel("board")==="edit"&&!get("chart").inert&&!failed;
}
function focusCard(id){
  const card=[...boardRoot.querySelectorAll(".boardTitle")].find(btn=>btn.dataset.task===id);
  (card??get("chart")).focus({preventScroll:true});
  card?.scrollIntoView({block:"nearest",inline:"nearest"});
}
function awaitingWork(t){
  return !!t.waitingFor.length||unmetPrerequisites(t.prerequisites);
}
function moveCard(id,status){
  const task=tasks.find(t=>t.id===id);
  if(!task||!workFilters.matches.has(id)||!statuses.includes(status)||task.status===status)return;
  if(!canMoveCard())return notice("This board is view only. Refresh to check access.");
  const report=overviewReport().tasks.find(t=>t.id===id);
  try{
    if(task.kind==="decision"&&status==="Done")throw Error("Open the milestone to review it and record the outcome.");
    if(["In progress","Done"].includes(status)&&awaitingWork(report))
      throw Error("Finish the outstanding requirements first. Open the task for details.");
    applyEdit(task,{status});
    focusCard(id);
  }catch(error){notice(error.message)}
}
function allowDrop(lane,status){
  lane.ondragover=event=>{
    if(!draggedCard||!canMoveCard())return;
    event.preventDefault();
    lane.classList.add("dropTarget");
  };
  lane.ondragleave=event=>{
    if(!lane.contains(event.relatedTarget))lane.classList.remove("dropTarget");
  };
  lane.ondrop=event=>{
    event.preventDefault();
    lane.classList.remove("dropTarget");
    if(draggedCard)moveCard(draggedCard,status);
    draggedCard=null;
  };
}
function taskCard(lane,task,report,parent){
  const card=add(lane,"article","boardCard");
  const open=button(card,"boardTitle","Open "+task.name,()=>showTask(task));
  open.dataset.task=task.id;
  add(open,"small","",[task.priority&&task.priority+" priority",parent?.name||task.group||kinds.get(task.kind)].filter(Boolean).join(" · "));
  add(open,"strong","",task.name);
  if(editing||task.teamLabel)add(open,"span","",editing?task.assignee||"Unassigned":task.teamLabel);
  add(open,"span","",rangeLabel(task));
  if(task.kind==="decision")add(open,"b","boardFlag","Milestone");
  if(editing&&task.status!=="Done"&&awaitingWork(report))add(open,"b","boardFlag waiting","Waiting on requirements");
  if(!canMoveCard())return;
  const options=timeSelect(card,"Move "+task.name,statuses.map(value=>[value,value]));
  options.value=task.status;
  options.onchange=()=>{
    const value=options.value;
    options.value=task.status;
    moveCard(task.id,value);
  };
  open.draggable=true;
  open.ondragstart=event=>{
    draggedCard=task.id;
    event.dataTransfer.effectAllowed="move";
    event.dataTransfer.setData("text/plain",task.name);
  };
  open.ondragend=()=>{
    draggedCard=null;
    for(const lane of boardRoot.querySelectorAll(".dropTarget"))lane.classList.remove("dropTarget");
  };
}
function boardReviews(row){
  if(!viewKeys().includes("deliverables"))return;
  const {rangeStart,rangeEnd}=timeChart.dataset;
  const reviews=scopedPlan.deliverables?.filter(item=>item.status==="In review"&&
    (!filterDates()||!item.due||item.due>=rangeStart&&item.due<=rangeEnd));
  if(!reviews?.length)return;
  const label=reviews.length+" awaiting review";
  const view=action(row,label,()=>{
    if(!viewKeys().includes("deliverables"))return;
    if(reviews.length===1&&tabLevel("deliverables")==="edit"&&tabLevel("list")==="edit"){
      recordForm("deliverable",reviews[0]);
      return;
    }
    filters.set("deliverables",{query:"",filter:"In review",page:0});
    selectSection("deliverables");
  },"boardReviews");
  view.title=reviews.length===1?reviews[0].name:label;
}
// Keep the toolbar in place while the status columns scroll independently.
let boardOffset=0;
const laneOffsets=new Map();
const boardSize=new ResizeObserver(()=>{
  syncBoardNav();
  for(const cards of boardRoot.querySelectorAll(".boardCards"))
    cards.tabIndex=cards.scrollHeight>cards.clientHeight?0:-1;
});
function syncBoardNav(){
  const lanes=boardRoot.querySelector(".boardLanes");
  if(!lanes?.clientWidth)return;
  const nav=boardTools.querySelector(".boardNav");
  const limit=lanes.scrollWidth-lanes.clientWidth;
  nav.hidden=limit<=1;
  lanes.tabIndex=nav.hidden?-1:0;
  nav.firstElementChild.disabled=lanes.scrollLeft<=1;
  nav.lastElementChild.disabled=lanes.scrollLeft>=limit-1;
}
function boardNavigation(row,lanes){
  lanes.id="statusColumns";
  lanes.setAttribute("role","region");
  lanes.setAttribute("aria-label","Board columns");
  const nav=add(row,"div","boardNav");
  function step(direction){
    const [first,second]=lanes.children;
    const stride=second.offsetLeft-first.offsetLeft;
    if(!stride)return;
    const index=direction>0?Math.floor((lanes.scrollLeft+1)/stride)+1:Math.ceil((lanes.scrollLeft-1)/stride)-1;
    lanes.scrollTo({left:index*stride});
  }
  for(const [direction,label,symbol] of [[-1,"Previous column","‹"],[1,"Next column","›"]]){
    const control=button(nav,"step",label,()=>step(direction));
    control.textContent=symbol;
    control.title=label;
    control.setAttribute("aria-controls",lanes.id);
  }
  lanes.onkeydown=event=>{
    if(event.target!==lanes||!["ArrowLeft","ArrowRight"].includes(event.key))return;
    event.preventDefault();
    step(event.key==="ArrowRight"?1:-1);
  };
  lanes.addEventListener("scroll",syncBoardNav,{passive:true});
  lanes.scrollTo({left:boardOffset,behavior:"instant"});
  boardSize.observe(lanes);
  syncBoardNav();
}
function drawTaskLayout(){
  const board=boardVisible();
  // Save before switching layout, while the scroll boxes still have their height.
  const previous=boardRoot.querySelector(".boardLanes");
  if(previous?.clientWidth){
    boardOffset=previous.scrollLeft;
    for(const list of previous.querySelectorAll(".boardCards"))laneOffsets.set(list.dataset.status,list.scrollTop);
  }
  timeChart.classList.toggle("kanban",board);
  layoutSwitch.hidden=section!=="list"||!["list","board"].every(key=>workViews().includes(key));
  for(const button of layoutSwitch.children)button.setAttribute("aria-pressed",String(button.dataset.layout===taskLayout));
  const tools=get("schedule").querySelector(".timeTools");
  if(layoutSwitch.parentNode!==tools)tools.prepend(layoutSwitch);
  boardTools.remove();
  boardTools.replaceChildren();
  boardSize.disconnect();
  boardRoot.replaceChildren();
  boardRoot.remove();
  draggedCard=null;
  if(!board)return;
  get("rows").after(boardRoot);
  timeChart.setAttribute("aria-label","Task board");
  get("hint").textContent=canMoveCard()?"Drag a card or choose a status. Open its title for details.":"View only";
  const row=boardTools;
  get("viewOptions").before(row);
  if(editing)boardReviews(row);
  const lanes=add(boardRoot,"div","boardLanes");
  const reports=new Map(overviewReport().tasks.map(t=>[t.id,t]));
  const byId=new Map(tasks.map(t=>[t.id,t]));
  const visible=tasks.filter(t=>workFilters.matches.has(t.id));
  for(const status of statuses){
    const cards=visible.filter(t=>t.status===status);
    const lane=add(lanes,"section","boardLane");
    lane.setAttribute("aria-label",status);
    const title=add(lane,"h3","",status);
    add(title,"span","",cards.length);
    const list=add(lane,"div","boardCards");
    list.dataset.status=status;
    list.setAttribute("role","group");
    list.setAttribute("aria-label",status+" cards");
    for(const task of cards)taskCard(list,task,reports.get(task.id),byId.get(task.parentId));
    if(!cards.length)add(list,"p","","No tasks");
    if(canMoveCard())allowDrop(lane,status);
  }
  boardNavigation(row,lanes);
  for(const list of lanes.querySelectorAll(".boardCards"))list.scrollTop=laneOffsets.get(list.dataset.status)??0;
}
