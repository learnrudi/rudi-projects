// A role groups work by responsibility. Selecting a person opens their assignments.
function drawRoleBrief(){
  const body=get("overview").querySelector(".brief");
  if(body.classList.contains("roleBrief"))return;
  body.classList.add("roleBrief");
  body.replaceChildren();
  const details=add(body,"div");
  add(details,"h3","","Job description");
  add(details,"p","reviewText",plan.strategy||"Add the job description in the brief.");
  const responsibilities=sectionNames(plan);
  add(details,"h3","","Job responsibilities");
  responsibilities.forEach((name,index)=>action(details,name+" →",()=>{
    selectSection("list");
    const filter=get("filter");
    filter.value=String(index);
    filter.onchange();
    get("listTab").focus();
  },"workLink"));
  if(!responsibilities.length&&tabLevel("list")==="edit")action(details,"Add a responsibility",()=>showSection());
  if(plan.target){
    add(details,"h3","","Success measure");
    add(details,"p","",plan.target);
  }
  if(tabLevel("overview")==="edit")drawLinks(details);
  if(viewKeys().includes("library")&&plan.library?.items?.length)
    action(details,"View role documents →",()=>selectSection("library"),"workLink");

  if(!viewKeys().includes("team"))return;
  const team=add(body,"div");
  for(const [type,label] of [["human","Employees"],["agent","Proposed agents"]]){
    add(team,"h3","",label);
    const people=plan.team.filter(m=>m.type===type);
    for(const member of people){
      const link=button(team,"workLink roleMember","View "+member.name+" on Team",()=>openTeamMember(member.name));
      add(link,"strong","",member.name);
      add(link,"span","",member.role||type);
      if(member.supervisor)add(link,"small","","Supervised by "+member.supervisor);
    }
    if(!people.length&&tabLevel("team")==="edit")action(team,type==="human"?"Add human":"Add agent",()=>showMember(null,type));
  }
  if(plan.team.length)action(team,"Manage team →",()=>selectSection("team"));
}

// The shared timeline creates fresh rows on each render. Only a role has this extra column.
function drawRoleSources(){
  for(const [name,{fold,body}] of phaseRows){
    const list=tasks.filter(t=>t.group===name);
    if(list.length){
      const done=list.filter(t=>t.status==="Done").length;
      const count=add(fold,"small","sectionTotal",done+" / "+list.length+" done");
      fold.querySelector("svg").before(count);
    }else if(chosenWeek)body.querySelector(".emptySection").textContent="No tasks scheduled this week.";
  }
  for(const t of tasks){
    const {row,from,title}=rows.get(t.id);
    let label=cadences.get(t.cadence);
    if(chosenWeek&&t.end<chosenWeek)label="Carried over · "+shortDate(t.end);
    if(t.completedOn&&t.status!=="Done")label="Completed later · "+shortDate(t.completedOn);
    if(label)add(title,"small","repeatHint",label);
    const sources=add(row,"span","listOnly sourceCell",t.sources||"—");
    from.before(sources);
    sources.id="sources-"+t.id;
    if(t.sources)row.setAttribute("aria-describedby",sources.id);
  }
}

let chosenWeek;
let scopedPlan;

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
  return scheduledWeek(plan,chosenWeek);
}
function editorWindow(){
  if(plan.type!=="role"){
    chosenWeek=undefined;
    scopedPlan=plan;
    return plan;
  }
  const first=bounds(plan)[0];
  const today=localDay();
  if(chosenWeek===undefined||(chosenWeek&&chosenWeek<monday(first))){
    const dates=plan.tasks.map(t=>t.start).concat(plan.deliverables.map(d=>d.due)).filter(d=>d&&d>=first).sort();
    chosenWeek=monday(today>=first?today:dates[0]||first);
  }
  scopedPlan=roleWindow(plan,chosenWeek);
  return scopedPlan;
}

function makeWeekPicker(){
  const group=add(get("workspaceTabs").parentElement,"div","weekPicker");
  group.id="weekPicker";
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Role schedule");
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
    showPanel(plan.name,"Go to week","Choose any date from the start of the role.",palette[0][0]);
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

// Keep the week controls available on every tab. In the compact Gantt
// toolbar they take the place of the project's period navigator.
function placeWeekPicker(){
  const picker=get("weekPicker");
  if(!picker)return;
  const tools=get("schedule").querySelector(".compactTools");
  const inline=tools&&section==="gantt"&&get("empty").hidden;
  const parent=inline?tools:get("workspaceTabs").parentElement;
  if(picker.parentElement!==parent){
    if(inline)parent.prepend(picker);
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
