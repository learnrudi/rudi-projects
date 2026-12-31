// Preserve supervision and roster shortcuts inside the operation brief.
function operationTeam(body){
  if(!viewKeys().includes("team"))return;
  const team=add(body,"div");
  for(const [type,label] of [["human","Employees"],["agent","Proposed AI teammates"]]){
    add(team,"h3","",label);
    const people=plan.team.filter(m=>m.type===type);
    for(const member of people){
      const link=button(team,"workLink roleMember","View "+member.name+" on Team",()=>openTeamMember(member.name));
      add(link,"strong","",member.name);
      if(member.supervisor)add(link,"small","","Supervised by "+member.supervisor);
    }
    if(!people.length&&tabLevel("team")==="edit")action(team,type==="human"?"Add person":"Add AI teammate",()=>showMember(null,type));
  }
  if(plan.team.length)action(team,"Manage team →",()=>selectSection("team"));
}

// Keep operation hints independent of the personal task-list column.
function drawTaskSources(){
  const enabled=showSourceColumn();
  get("chart").classList.toggle("showSources",enabled);
  const documents=enabled?sourceDocumentNames():new Map();
  if(chosenWeek)for(const empty of get("rows").querySelectorAll(".emptySection"))
    empty.textContent="No tasks scheduled this week.";
  for(const t of tasks){
    const {row,from,title}=rows.get(t.id);
    let label=cadences.get(t.cadence);
    if(chosenWeek&&t.end<chosenWeek)label="Carried over · "+shortDate(t.end);
    if(plan.type==="role"&&t.completedOn&&t.status!=="Done")label="Completed later · "+shortDate(t.completedOn);
    if(label)add(title,"small","repeatHint",label);
    if(!enabled)continue;
    const names=[...taskSourceNames(t),...(documents.get(t.id)??[])];
    const sources=add(row,"span","listOnly sourceCell");
    add(sources,"span","sourceName",names[0]||"—");
    if(names.length>1)add(sources,"small","sourceMore","+"+(names.length-1));
    sources.title=names.join("\n");
    from.before(sources);
    sources.id="sources-"+t.id;
    if(names.length){
      sources.setAttribute("aria-label",names.join(", "));
      row.setAttribute("aria-describedby",sources.id);
    }
  }
}

let chosenWeek;
let scopedPlan;

let allowTaskCopy;

// Follow local Mondays without changing a week the user explicitly selected.
let followingWeek=monday(localDay());
let rolloverTimer;
function watchMonday(){
  clearTimeout(rolloverTimer);
  if(plan.type!=="role"||chosenWeek!==followingWeek)return;
  const current=monday(localDay());
  if(current!==followingWeek){
    if(panel.open){
      panel.addEventListener("close",watchMonday,{once:true});
      return;
    }
    followingWeek=current;
    selectWeek(current);
    return;
  }
  const next=new Date();
  next.setDate(next.getDate()+7-((next.getDay()+6)%7));
  next.setHours(0,0,0,0);
  rolloverTimer=setTimeout(watchMonday,Math.max(100,next.getTime()-Date.now()));
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)watchMonday()});

function selectWeek(value){
  chosenWeek=value;
  filters.delete("deliverables");
  render();
  for(const pane of ["overview","team","records","chart"])get(pane).scrollTop=0;
}

// Materialize only the week being edited. A preview, timer or week change never saves a plan.
function editableWeek(){
  return scheduledWeek(plan,chosenWeek,allowTaskCopy);
}
function editorWindow(){
  if(plan.type!=="role"){
    chosenWeek=undefined;
    scopedPlan={...plan,tasks:activeTasks(plan.tasks)};
    return scopedPlan;
  }
  const first=bounds(plan)[0];
  const today=localDay();
  if(chosenWeek===undefined||(chosenWeek&&chosenWeek<monday(first))){
    const dates=activeTasks(plan.tasks).map(t=>t.start).concat(plan.deliverables.map(d=>d.due)).filter(d=>d&&d>=first).sort();
    chosenWeek=monday(today>=first?today:dates[0]||first);
  }
  scopedPlan=roleWindow(plan,chosenWeek,allowTaskCopy);
  scopedPlan={...scopedPlan,tasks:activeTasks(scopedPlan.tasks)};
  return scopedPlan;
}

function makeWeekPicker(){
  const group=add(get("workspaceTabs").parentElement,"div","weekPicker");
  group.id="weekPicker";
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Operation schedule");
  const step=n=>selectWeek(addDays(chosenWeek||monday(localDay()),7*n));
  button(group,"weekStep","Previous week",()=>step(-1)).textContent="‹";
  const select=add(group,"select");
  select.id="weekStart";
  select.setAttribute("aria-label","Week starting Monday");
  // The narrow toolbar offers the calendar through the week menu.
  select.onchange=()=>{
    if(select.value!=="date")return selectWeek(select.value);
    select.value=chosenWeek;
    jump.click();
  };
  const next=button(group,"weekStep","Next week",()=>step(1));
  next.id="nextWeek";
  next.textContent="›";
  const jump=button(group,"weekStep","Go to date",()=>{
    showPanel(plan.name,"Go to week","Choose any date from the start of the operation.",palette[0][0]);
    const {field,finish}=editor();
    const minimum=bounds(plan)[0];
    const date=field("Date","date",chosenWeek||localDay(),{wide:true,required:true});
    if(date.value<minimum)date.value=minimum;
    finish("Go to week",()=>selectWeek(monday(date.value)));
    date.focus();
  });
  jump.title="Go to date";
  jump.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 15h3"/></svg>';
  return group;
}

// Share one row with the schedule actions in both compact views.
const smallWorkView=matchMedia("(max-width:760px)");
smallWorkView.addEventListener("change",placeWeekPicker);
function placeWeekPicker(){
  const picker=get("weekPicker");
  if(!picker)return;
  const tools=get("schedule").querySelector(".compactTools");
  const inline=tools&&isScheduleTab(section)&&get("empty").hidden;
  const inSheet=inline&&smallWorkView.matches&&(boardVisible()||section==="calendar");
  const parent=inSheet?tools.querySelector(".scheduleSheet"):inline?tools:get("workspaceTabs").parentElement;
  if(picker.parentElement!==parent){
    if(inline&&!inSheet)parent.prepend(picker);
    else parent.append(picker);
  }
}

function drawWeekPicker(){
  if(plan.type!=="role"){get("weekPicker")?.remove();return}
  const group=get("weekPicker")||makeWeekPicker();
  const first=monday(bounds(plan)[0]);
  const today=monday(localDay());
  const select=get("weekStart");
  select.replaceChildren();
  add(select,"option","","All weeks").value="";
  // Keep nearby weeks and the start accessible even for a long-running role.
  const choices=new Set([first]);
  for(const center of [chosenWeek,today,first]){
    if(!center)continue;
    for(let offset=-12;offset<=13;offset++){
      const date=addDays(center,offset*7);
      if(date>=first&&date<="9999-12-25")choices.add(date);
    }
  }
  for(const date of [...choices].sort()){
    const label=date===today?"This week · ":"Week of ";
    add(select,"option","",label+shortDate(date)).value=date;
  }
  add(select,"option","","Go to date…").value="date";
  group.dataset.week=chosenWeek?shortDate(chosenWeek).split(",")[0]:"All weeks";
  select.value=chosenWeek;
  group.firstElementChild.disabled=!chosenWeek||chosenWeek<=first;
  get("nextWeek").disabled=!chosenWeek||chosenWeek>="9999-12-20";
  if(chosenWeek===today)followingWeek=chosenWeek;
  watchMonday();
}

function roleGrid(){
  const start=chosenWeek||bounds(plan)[0];
  const end=chosenWeek?addDays(start,6):roleHorizon(plan,localDay());
  first=Date.parse(start);
  days=(Date.parse(end)-first)/DAY+1;
  get("period").textContent=cloudRange({start,end});
  timeChart.dataset.rangeStart=start;
  timeChart.dataset.rangeEnd=end;
  timeChart.style.setProperty("--calendar-width","0px");
  timeView.mode="fit";
  drawScale(first,Date.parse(end),chosenWeek?"day":"week");
  return document.createDocumentFragment();
}

function repeatPicker(field,item){
  if(plan.type!=="role")return null;
  if(item.cadence){
    add(content,"p","repeatNote",cadences.get(item.cadence)+" · Changes apply only to this occurrence.");
    return null;
  }
  const picker=field("Repeat","select","",{wide:true,choices:[["","Does not repeat"],...cadences]});
  const hint=add(picker.parentElement,"small","parentHint","Continues each week or month. New occurrences start without notes, links or reviews.");
  picker.onchange=()=>{hint.hidden=!picker.value};
  picker.onchange();
  return picker;
}

function completionDate(t){
  const today=localDay();
  const outside=chosenWeek&&(today<chosenWeek||today>addDays(chosenWeek,6));
  return outside?(t.end<chosenWeek?chosenWeek:t.end):today;
}

function completionFields(field,t,status){
  const review=field("Review outcome","select",t.review||"",{choices:reviewOptions});
  const completed=field("Completed on","date",t.completedOn||"",{required:true});
  completed.removeAttribute("min");
  completed.removeAttribute("max");
  function sync(){
    const open=status.value!=="Done";
    for(const el of [review,completed]){
      el.disabled=open;
      el.parentElement.hidden=open;
    }
    if(!open&&!completed.value)completed.value=t.status==="Done"?t.end:completionDate(t);
  }
  sync();
  status.addEventListener("change",sync);
  return ()=>status.value==="Done"?{review:review.value,completedOn:completed.value}:{};
}
