// A calendar date selects work in the shared schedule. Only the view and cursor
// live here. Task dates, attachments and edit permissions stay with the editor.
// Separate approved calendar entries never become tasks on the board or list.
function calendarWork(){
  const items=tasks.filter(task=>workFilters.matches.has(task.id));
  return editing?items:items.concat(approvedCalendarEvents());
}
const calendarState={mode:"month",day:null,meetings:false};
const calendarRoot=document.createElement("div");
calendarRoot.className="workCalendar";
const calendarDate=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",weekday:"short",month:"short",day:"numeric"});
const calendarMonth=new Intl.DateTimeFormat("en-US",{timeZone:"UTC",month:"long",year:"numeric"});
const calendarCovers=(t,day)=>t.start<=day&&t.end>=day;
const calendarSort=(a,b)=>Number(b.kind==="meeting")-Number(a.kind==="meeting")||
  a.name.localeCompare(b.name);
function calendarLimits(){
  const [start,end]=workBounds(plan);
  const {rangeStart,rangeEnd}=timeChart.dataset;
  return [start>rangeStart?start:rangeStart,end<rangeEnd?end:rangeEnd];
}
function focusCalendarItem(id,clip=false){
  const inDay=panel.open&&calendarDayView;
  if(clip&&inDay)openCalendarDay(id);
  const source=inDay?content:calendarRoot;
  const row=[...source.querySelectorAll(".calEntry")].find(node=>node.dataset.item===id);
  const target=(clip&&row?.querySelector(".taskDocCount,.taskDocAttach"))||row?.querySelector(".calOpen")||
    calendarRoot.querySelector(".calDay[aria-pressed=true]")||calendarOptions.querySelector(".calModes [aria-pressed=true]");
  target?.focus({preventScroll:true});
  target?.scrollIntoView({block:"nearest",inline:"nearest"});
}
function calendarEntry(parent,t){
  const row=add(parent,"div","calEntry");
  row.dataset.item=t.id;
  row.dataset.kind=t.kind;
  const open=button(row,"calOpen","Open "+kinds.get(t.kind).toLowerCase()+" "+t.name,()=>{
    showTask(t);
  });
  open.setAttribute("aria-haspopup","dialog");
  const kind=[kinds.get(t.kind),t.status].filter(Boolean).join(" · ");
  add(open,"small","calKind",kind);
  add(open,"strong","",t.name);
  add(open,"span","",(editing?[t.assignee||"Unassigned",rangeLabel(t)]:[t.teamLabel,rangeLabel(t)].filter(Boolean)).join(" · "));
  if(!editing)return;
  const count=taskDocumentCounts.get(t.id);
  if(count||canAttachHere())taskDocumentButton(row,t,count);
}
function calendarItems(parent,items,title){
  const section=add(parent,"section","calGroup");
  const heading=add(section,"h3","",title);
  add(heading,"span","",items.length);
  if(!items.length)add(section,"p","calEmpty",calendarState.meetings?"No meetings on this day.":"No work on this day.");
  for(const t of items)calendarEntry(section,t);
}
function calendarAgenda(parent,items,from){
  const grouped=new Map();
  for(const item of items){
    const date=item.start<from?from:item.start;
    if(!grouped.has(date))grouped.set(date,[]);
    grouped.get(date).push(item);
  }
  for(const day of [...grouped.keys()].sort()){
    const title=calendarDate.format(Date.parse(day))+", "+day.slice(0,4);
    calendarItems(parent,grouped.get(day),title);
  }
  if(!items.length)add(parent,"p","calEmpty",calendarState.meetings?"No meetings match these dates and filters.":"No work matches these dates and filters.");
}
// The day drawer and the task editor share one dialog. Remember the day's
// filtered order even when the task form replaces the list inside the dialog.
let calendarDayView=null;
function calendarReviewIds(){
  if(calendarDayView)return calendarDayView.ids;
  return [...calendarRoot.querySelectorAll(".calEntry")].map(row=>row.dataset.item);
}
function selectCalendarDay(date,items,task=null){
  calendarState.day=date;
  for(const day of calendarRoot.querySelectorAll(".calDay"))
    day.setAttribute("aria-pressed",String(day.dataset.date===date));
  calendarDayView={date,ids:items.map(item=>item.id),direct:!!task,opener:document.activeElement};
  if(task)showTask(task);
  else openCalendarDay();
}
function calendarAddAction(header,date,kind){
  const meeting=kind==="meeting";
  const trigger=action(header,meeting?"+ Meeting":"+ Task",()=>{
    if(section!=="calendar"||tabLevel("calendar")!=="edit"||failed)return;
    showTask(null,"",activePhase||sectionNames(plan)[0]||"",null,{start:date,end:date,kind});
  },"calAdd");
  trigger.setAttribute("aria-label",meeting?"Add meeting":"Add task");
}
function openCalendarDay(focusId){
  if(!calendarDayView||section!=="calendar"||!viewKeys().includes("calendar"))return;
  const {date,ids}=calendarDayView;
  const byId=new Map(calendarWork().map(t=>[t.id,t]));
  const items=ids.map(id=>byId.get(id)).filter(Boolean);
  calendarDayView.ids=items.map(t=>t.id);
  calendarDayView.direct=false;
  const title=calendarDate.format(Date.parse(date))+", "+date.slice(0,4);
  showPanel("Calendar",title,"",palette[0][0]);
  panel.classList.add("taskDrawer");
  const list=add(content,"div","calDayList");
  if(editing&&tabLevel("calendar")==="edit"&&!failed){
    const actions=add(list,"div","calDayActions");
    if(!calendarState.meetings)calendarAddAction(actions,date,"work");
    calendarAddAction(actions,date,"meeting");
  }
  calendarItems(list,items,calendarState.meetings?"Meetings":"Work items");
  if(focusId){
    const row=[...list.querySelectorAll(".calEntry")].find(el=>el.dataset.item===focusId);
    row?.querySelector(".calOpen").focus();
  }
}
function calendarBackAction(task){
  if(!calendarDayView)return;
  const back=action(content,"‹ Back to day",()=>{
    if(leaveTask(true))openCalendarDay(task.id);
  },"textAction calBack");
  content.prepend(back);
}
function closeCalendarDay(id){
  const {date,direct,opener}=calendarDayView;
  calendarDayView=null;
  content.querySelector(".calDayList")?.remove();
  // The native close event runs after focus returns to the opener. Keep
  // any newer keyboard selection the user has already made in the grid.
  if(document.activeElement!==opener&&calendarRoot.contains(document.activeElement))return;
  const day=calendarRoot.querySelector('.calDay[data-date="'+date+'"]');
  if(!day||day.disabled)return focusCalendarItem(id);
  const entry=direct&&[...day.parentElement.querySelectorAll(".calSummary")].find(el=>el.dataset.item===id);
  const target=entry?.offsetWidth?entry:day;
  target.focus({preventScroll:true});
  target.scrollIntoView({block:"nearest",inline:"nearest"});
}
function calendarGrid(parent,items,firstDay,lastDay,low,high,week){
  const grid=add(parent,"div","calGrid");
  grid.setAttribute("role","group");
  grid.setAttribute("aria-label",week?"Week dates":"Month dates");
  for(const label of ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"])add(grid,"span","calWeekday",label);
  const start=monday(firstDay);
  const cells=week?7:7*Math.ceil(((Date.parse(lastDay)-Date.parse(start))/DAY+1)/7);
  for(let i=0;i<cells;i++){
    const date=addDays(start,i);
    if(date<firstDay||date>lastDay||i&&date===addDays(start,i-1)){
      add(grid,"div","calBlank");
      continue;
    }
    const active=date>=low&&date<=high;
    const matches=active?items.filter(t=>calendarCovers(t,date)):[];
    const meetings=matches.filter(t=>t.kind==="meeting").length;
    const label=calendarDate.format(Date.parse(date))+", "+date.slice(0,4);
    const cell=add(grid,"div","calCell");
    const openDay=()=>selectCalendarDay(date,matches);
    const day=button(cell,"calDay",label+", "+matches.length+" work items, "+meetings+" meetings",openDay);
    day.disabled=!active;
    day.dataset.date=date;
    day.setAttribute("aria-haspopup","dialog");
    day.setAttribute("aria-pressed",String(date===calendarState.day));
    if(date===todayISO)day.setAttribute("aria-current","date");
    add(day,"span","calNumber",String(Number(date.slice(-2))));
    if(!matches.length)continue;
    const count=add(day,"span","calCount",matches.length);
    count.classList.toggle("hasMeeting",meetings>0);
    const limit=week?matches.length:2;
    for(const item of matches.slice(0,limit)){
      const summary=button(cell,"calSummary","Open "+item.name+" on "+label,()=>{
        selectCalendarDay(date,matches,item);
      });
      summary.textContent=item.name;
      summary.title=item.name;
      summary.dataset.item=item.id;
      summary.setAttribute("aria-haspopup","dialog");
      summary.dataset.kind=item.kind;
    }
    if(matches.length>limit){
      const more=button(cell,"calMore","Show all "+matches.length+" items on "+label,openDay);
      more.textContent="+"+(matches.length-limit)+" more";
      more.setAttribute("aria-haspopup","dialog");
    }
  }
}
function changeCalendar(control,change){
  change();
  drawWorkCalendar();
  const next=get("schedule").querySelector('[data-control="'+control+'"]');
  (next?.disabled?calendarOptions.querySelector(".calModes [aria-pressed=true]"):next)?.focus({preventScroll:true});
}
// On a phone the date and navigation stay in the toolbar. The same controls
// for month, week and agenda move into the existing options sheet.
const smallCalendar=matchMedia(editing?"(max-width:760px)":"(max-width:1000px)");
const calendarTools=document.createElement("div");
const calendarOptions=document.createElement("div");
calendarOptions.className="calOptions";
function placeCalendarOptions(){
  if(!calendarTools.isConnected)return;
  const target=smallCalendar.matches?get("schedule").querySelector(".scheduleSheet"):calendarTools;
  target.append(calendarOptions);
}
smallCalendar.addEventListener("change",placeCalendarOptions);
calendarTools.className="calToolbar";
function calendarToolbar(period,week,low,high){
  const bar=calendarTools;
  const parent=get("schedule").querySelector(".timeTools");
  parent.querySelector(".periodNav").before(bar);
  const nav=add(bar,"div","calNavigation");
  const [start,end]=period;
  const agenda=calendarState.mode==="agenda";
  function step(delta){
    const direction=delta<0?"Previous":"Next";
    const name=direction+" "+(week?"week":"month");
    const arrow=button(nav,"calArrow",name,()=>changeCalendar(direction,()=>{
      const date=week?addDays(start,delta*7):iso(monthOffset(Date.parse(start),delta));
      calendarState.day=date<low?low:date;
    }));
    arrow.dataset.control=direction;
    arrow.textContent=delta<0?"‹":"›";
    arrow.disabled=delta<0?start<=low:end>=high;
  }
  if(!agenda&&!chosenWeek)step(-1);
  const title=add(nav,"h2","",agenda?"Agenda":week?cloudRange({start,end}):calendarMonth.format(Date.parse(start)));
  title.setAttribute("aria-live","polite");
  if(!agenda&&!chosenWeek)step(1);
  if(!agenda&&todayISO>=low&&todayISO<=high){
    action(nav,"Today",()=>changeCalendar("today",()=>{calendarState.day=todayISO}),"calToday").dataset.control="today";
  }
  placeCalendarOptions();
  const controls=calendarOptions;
  const modes=add(controls,"div","calModes");
  modes.setAttribute("role","group");
  modes.setAttribute("aria-label","Calendar layout");
  for(const [mode,name] of [["month","Month"],["week","Week"],["agenda","Agenda"]]){
    const control=action(modes,name,()=>changeCalendar(mode,()=>{
      calendarState.mode=mode;
      if(mode==="month"&&chosenWeek)selectWeek("");
    }),"calMode");
    control.dataset.control=mode;
    control.setAttribute("aria-pressed",String(mode===calendarState.mode));
  }
  const filter=add(controls,"label","calMeetings");
  const toggle=add(filter,"input");
  toggle.type="checkbox";
  toggle.checked=calendarState.meetings;
  toggle.dataset.control="meetings";
  toggle.onchange=()=>changeCalendar("meetings",()=>{
    calendarState.meetings=toggle.checked;
    if(toggle.checked)calendarState.day=null;
  });
  add(filter,"span","","Meetings only");
}
function drawWorkCalendar(){
  const active=section==="calendar"&&viewKeys().includes("calendar")&&!pristinePlan();
  timeChart.classList.toggle("calendarView",active);
  calendarOptions.remove();
  calendarOptions.replaceChildren();
  calendarTools.remove();
  calendarTools.replaceChildren();
  calendarRoot.remove();
  calendarRoot.replaceChildren();
  if(!active){
    if(workFilters.count&&workFilters.matches)workFilters.count.textContent=workFilters.matches.size+" of "+workFilters.total+" work items";
    return;
  }
  get("rows").after(calendarRoot);
  get("listTab").setAttribute("aria-pressed","false");
  timeChart.setAttribute("aria-label","Work calendar");
  get("hint").textContent="Choose a day to see all its work or open a task directly.";
  const [low,high]=calendarLimits();
  const visible=calendarWork().filter(t=>!calendarState.meetings||t.kind==="meeting");
  const items=visible.filter(t=>t.start&&t.end&&t.end>=low&&t.start<=high).sort(calendarSort);
  const undated=visible.filter(t=>!t.start||!t.end);
  const state=calendarState;
  if(chosenWeek&&state.mode==="month")state.mode="week";
  const total=workFilters.total+(editing?0:review.calendarEvents?.length??0);
  workFilters.count.textContent=visible.length+" of "+total+" work items";
  if(!state.day||state.day<low||state.day>high){
    const upcoming=items.filter(t=>t.end>=todayISO).sort((a,b)=>a.start.localeCompare(b.start));
    const anchor=upcoming.find(t=>t.kind==="meeting")??upcoming[0]??items[0];
    const day=anchor?.start??todayISO;
    state.day=day<low?low:day>high?high:day;
  }
  const week=state.mode==="week";
  const start=week?monday(state.day):state.day.slice(0,8)+"01";
  const end=week?addDays(start,6):iso(monthOffset(Date.parse(start),1)-DAY);
  calendarToolbar([start,end],week,low,high);
  if(low>high){
    add(calendarRoot,"p","calEmpty","These dates fall outside the initiative. Choose another range or All dates.");
    return;
  }
  const agenda=state.mode==="agenda";
  const body=add(calendarRoot,"div","calBody"+(agenda?" agendaMode":week?" weekMode":""));
  if(agenda){
    const details=add(body,"div","calDetails");
    const heading=add(details,"div","calHeading");
    add(heading,"h3","","Scheduled work");
    if(editing&&tabLevel("calendar")==="edit"&&!failed)calendarAddAction(heading,state.day,"meeting");
    calendarAgenda(details,items,low);
  }else calendarGrid(body,items,start,end,low,high,week);
  const earlier=chosenWeek?visible.filter(t=>t.end&&t.end<low):[];
  if(earlier.length)calendarItems(body,earlier,"Carried forward");
  if(undated.length)calendarItems(body,undated,"Unscheduled");
}
