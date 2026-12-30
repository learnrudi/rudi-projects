// UTC, inclusive bounds. Range changes never mutate the project's schedule.
const hosted=typeof cloudBar==="function";
const minDay=hosted?Date.UTC(2000,0,1):Date.UTC(1900,0,1);
const maxDay=hosted?Date.UTC(2099,11,31):Date.UTC(2100,1,28);
const within=time=>Math.max(minDay,Math.min(maxDay,time));
function monthOffset(time,offset){
  const d=new Date(time);
  return Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset,1);
}
function visibleSchedule(items){
  return hosted?fitSchedule(items):bounds(plan).map(Date.parse);
}
function fitSchedule(items){
  const dates=items.flatMap(t=>[t.start,t.end]).filter(Boolean).map(Date.parse).filter(Number.isFinite);
  const start=within(dates.length?Math.min(...dates):Date.now());
  const end=within(dates.length?Math.max(...dates):start);
  return [monthOffset(start,0),monthOffset(end,1)-DAY];
}
function presetWindow(time,count){
  const start=Math.min(monthOffset(within(time),0),monthOffset(maxDay,1-count));
  return [start,monthOffset(start,count)-DAY];
}
function scheduleWindow(view,items){
  const fit=visibleSchedule(items);
  if(view.mode==="fit")return fit;
  if(view.mode==="custom")return view.custom;
  const anchor=view.anchor??fit[0];
  if(editing&&view.mode==="3"){
    const start=monthOffset(anchor,-(new Date(anchor).getUTCMonth()%3));
    return [start,within(monthOffset(start,3)-DAY)];
  }
  return presetWindow(anchor,Number(view.mode));
}
function dateShift(task,mode,diff){
  const start=Date.parse(task.start),end=Date.parse(task.end);
  if(mode==="start")return {start:iso(Math.min(end,within(start+diff*DAY)))};
  if(mode==="end")return {due:iso(Math.max(start,within(end+diff*DAY)))};
  const step=Math.min(maxDay-end,Math.max(minDay-start,diff*DAY));
  return {start:iso(start+step),due:iso(end+step)};
}

const timeView={mode:null,anchor:null,scale:"auto",custom:null};
const dateText=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
function cloudDate(date){
  return dateText.format(Date.parse(date));
}
function cloudRange(t){
  if(!t.start||!t.end)return t.start?"From "+cloudDate(t.start):t.end?"Due "+cloudDate(t.end):"Unscheduled";
  if(t.start===t.end)return cloudDate(t.start);
  const from=t.start.slice(0,4)===t.end.slice(0,4)?monthShort.format(Date.parse(t.start))+" "+Number(t.start.slice(-2)):cloudDate(t.start);
  const to=t.start.slice(0,7)===t.end.slice(0,7)?Number(t.end.slice(-2))+", "+t.end.slice(0,4):cloudDate(t.end);
  return from+" – "+to;
}

function timeSelect(parent,label,choices){
  const input=add(parent,"select");
  input.setAttribute("aria-label",label);
  for(const [key,text] of choices)add(input,"option","",text).value=key;
  return input;
}
function timeControls(){
  const tools=document.createElement("div");
  tools.className=editing?"timeTools sharedDates":"timeTools";
  tools.setAttribute("role","group");
  tools.setAttribute("aria-label","Timeline controls");
  const chart=get("chart");
  chart.before(tools);
  taskFilters(tools);
  const periods=add(tools,"div","periodNav");
  const move=delta=>{
    if(editing)ganttScroll=0;
    timeView.anchor=monthOffset(first,delta*Number(timeView.mode));
    redrawTime();
  };
  const prev=action(periods,"‹",()=>move(-1),"step");
  prev.setAttribute("aria-label","Previous period");
  const label=add(periods,"strong");
  label.setAttribute("aria-live","polite");
  const next=action(periods,"›",()=>move(1),"step");
  next.setAttribute("aria-label","Next period");
  const actions=add(tools,"div","timeOptions");
  const range=timeSelect(actions,"Timeline range",[[1,"Month"],[3,"Quarter"],[6,"6 months"],[12,"Year"],
    [24,"2 years"],[36,"3 years"],[48,"4 years"],[60,"5 years"],[120,"10 years"],["fit",editing?"All dates":"Fit project"],["custom",editing?"Custom dates":"Custom"]]);
  const scale=timeSelect(actions,"Timeline scale",[["auto",editing?"Auto zoom":"Auto scale"],["day","Days"],["week","Weeks"],
    ["month","Months"],["quarter","Quarters"],["year","Years"]]);
  const fit=action(actions,editing?"Fit to screen":"Fit project",()=>{
    if(!editing)return chooseRange("fit");
    timeView.scale="auto";
    redrawTime();
  },"fitTime");
  fit.title=editing?"Fit the selected dates to the chart":"Show all scheduled work";
  range.title="Date range";
  if(editing)workFilters.allDates=()=>chooseRange("fit");
  if(editing)tools.append(get("workActions"));
  const custom=add(tools,"div","timeCustom");
  function input(text){
    const control=add(custom,"input");
    control.type="date";
    control.setAttribute("aria-label",text);
    control.min=iso(minDay);
    control.max=iso(maxDay);
    control.required=true;
    return control;
  }
  const from=input("Range start");
  add(custom,"span","","–");
  const to=input("Range finish");
  action(custom,"Apply range",()=>{
    to.setCustomValidity(to.value<from.value?"Finish must be on or after the start.":"");
    if(!from.reportValidity()||!to.reportValidity())return;
    if(editing)ganttScroll=0;
    timeView.custom=[from.valueAsNumber,to.valueAsNumber];
    redrawTime();
  },"applyTime");
  function chooseRange(mode){
    timeView.mode=mode;
    timeView.anchor=first;
    if(mode==="custom")timeView.custom=[first,first+(days-1)*DAY];
    if(!editing&&mode==="fit")timeView.scale="auto";
    if(editing)ganttScroll=0;
    redrawTime();
  }
  range.onchange=()=>chooseRange(range.value);
  scale.onchange=()=>{
    const old=get("scale").getBoundingClientRect();
    const center=chart.scrollLeft?(chart.scrollLeft+(old.width-chart.scrollWidth+chart.clientWidth)/2)/old.width:undefined;
    timeView.scale=scale.value;
    redrawTime(center);
  };
  if(!get("details"))scheduleOptions(tools,range);
  return (start,end)=>{
    range.value=timeView.mode;
    scale.value=timeView.scale;
    const fixed=["fit","custom"].includes(range.value);
    prev.disabled=fixed||start===minDay;
    next.disabled=fixed||end===maxDay;
    prev.hidden=next.hidden=fixed;
    fit.hidden=(editing||range.value==="fit")&&scale.value==="auto";
    custom.hidden=range.value!=="custom";
    from.value=iso(start);
    to.value=iso(end);
    const month=d=>monthShort.format(d)+" "+new Date(d).getUTCFullYear();
    const a=month(start),b=month(end);
    label.textContent=custom.hidden?(a===b?a:a+" – "+b):cloudRange({start:iso(start),end:iso(end)});
    if(editing&&range.value==="3")label.textContent="Q"+(Math.floor(new Date(start).getUTCMonth()/3)+1)+" "+new Date(start).getUTCFullYear();
    if(hosted)get("period").textContent=a===b?a:a+" – "+b;
    else{
      const [from,to]=bounds(plan).map(Date.parse).map(month);
      get("period").textContent=from===to?from:from+" – "+to;
    }
  };
}
// Initialize after the standalone editor has captured its clean download template.
let setTimeControls,calendarProject;
function redrawTime(center){
  if(!plan||get("chart").inert)return;
  if(hosted)cancelSchedule();
  const chart=get("chart");
  grid=cloudGrid();
  for(const t of tasks){
    const parts=rows.get(t.id);
    if(parts)placeSchedule(parts,t);
  }
  if(editing)applyFilters(false);
  const width=get("scale").getBoundingClientRect().width;
  const viewport=width-chart.scrollWidth+chart.clientWidth;
  chart.scrollLeft=center===undefined?0:Math.max(0,center*width-viewport/2);
  refreshViewport();
}

function cloudGrid(){
  const chart=get("chart");
  setTimeControls??=timeControls();
  if(editing&&plan.type==="role")return roleGrid();
  if(!hosted&&calendarProject!==bounds(plan).join("/")){
    calendarProject=bounds(plan).join("/");
    Object.assign(timeView,{mode:null,anchor:null,scale:"auto",custom:null});
  }
  if(!timeView.mode){
    const [a,b]=visibleSchedule(tasks);
    const quarterEnd=presetWindow(a,3)[1];
    timeView.mode=editing||b>quarterEnd||(!hosted&&b<quarterEnd)?"fit":"3";
  }
  const [start,end]=scheduleWindow(timeView,tasks);
  if(timeView.mode!=="fit")timeView.anchor=start;
  first=start;
  days=(end-start)/DAY+1;
  chart.dataset.rangeStart=iso(start);
  chart.dataset.rangeEnd=iso(end);
  setTimeControls(start,end);
  const auto=days<=31?"day":days<=188?"week":days<=400?"month":days<=2200?"quarter":"year";
  const scale=timeView.scale==="auto"?auto:timeView.scale;
  const minWidth={day:25,week:3.8,month:1.6,quarter:.39,year:.18}[scale];
  const fit=timeView.scale==="auto"&&(!hosted||timeView.mode==="fit");
  chart.style.setProperty("--calendar-width",fit?"0px":Math.ceil(days*minWidth)+"px");
  drawScale(start,end,scale);
  return document.createDocumentFragment();
}

// Only draw visible header cells plus a buffer. All rows share a single
// set of background rules instead of cloning a calendar for every task.
const timeChart=get("chart");
let refreshScale=()=>{};
function drawScale(start,end,scale){
  const months=get("months"),ticks=get("weeks");
  const detail=scale==="day"||scale==="week";
  const unit={day:"Days",week:"Weeks",month:"Months",quarter:"Quarters",year:"Years"}[scale];
  ticks.setAttribute("aria-label",unit);
  function cell(parent,a,b,text){
    const el=add(parent,"span");
    const clipped=Math.max(a,start);
    el.style.left=percent((clipped-start)/DAY);
    el.style.width=percent((Math.min(b,end+DAY)-clipped)/DAY);
    add(el,"b","",text);
  }
  let last="";
  refreshScale=()=>{
    const width=get("scale").clientWidth;
    if(!width)return;
    const px=width/days,chunk=640;
    if(timeView.mode==="fit"&&timeView.scale==="auto"){
      const best=px>=23?"day":px>=3.5||(editing&&days<=93)?"week":px>=1.45?"month":px>=.34?"quarter":"year";
      if(best!==scale)return drawScale(start,end,best);
    }
    const at=Math.floor(timeChart.scrollLeft/chunk);
    const key=at+"/"+width+"/"+timeChart.clientWidth;
    if(key===last)return;
    last=key;
    const from=start+Math.max(0,Math.floor((at-1)*chunk/px))*DAY;
    const until=Math.min(end,start+Math.ceil(((at+2)*chunk+timeChart.clientWidth)/px)*DAY);
    months.replaceChildren();
    ticks.replaceChildren();
    const year=new Date(from).getUTCFullYear();
    for(let a=detail?monthOffset(from,0):Date.UTC(year,0,1);a<=until;){
      const y=new Date(a).getUTCFullYear();
      const b=detail?monthOffset(a,1):scale==="year"?end+DAY:Date.UTC(y+1,0,1);
      const group=scale==="year"?"Calendar years":String(y);
      cell(months,scale==="year"?start:a,b,detail?monthShort.format(a)+" "+y:group);
      a=b;
    }
    const step=scale==="day"?1:7;
    const firstTick=scale==="day"?from:from-(new Date(from).getUTCDay()+6)%7*DAY;
    const interval=scale==="month"?1:scale==="quarter"?3:12;
    const origin=detail?firstTick:monthOffset(from,-(new Date(from).getUTCMonth()%interval));
    for(let a=origin;a<=until;){
      const d=new Date(a),m=d.getUTCMonth();
      const b=detail?a+step*DAY:monthOffset(a,interval);
      const label=detail?new Date(Math.max(start,a)).getUTCDate():
        scale==="month"?monthShort.format(a):scale==="quarter"?"Q"+(1+Math.floor(m/3)):d.getUTCFullYear();
      cell(ticks,a,b,label);
      a=b;
    }
  };
  refreshScale();
  const lines=[];
  if(!detail){
    const interval=scale==="month"?1:scale==="quarter"?3:12;
    for(let a=monthOffset(start,interval-new Date(start).getUTCMonth()%interval);a<=end;a=monthOffset(a,interval)){
      const pos=percent((a-start)/DAY);
      lines.push("transparent "+pos+",var(--line) "+pos+" calc("+pos+" + 1px),transparent calc("+pos+" + 1px)");
    }
  }
  const shift=scale==="week"?(new Date(start).getUTCDay()+6)%7:0;
  const background=detail?"repeating-linear-gradient(to right,var(--line) "+percent(-shift)+" "+
    "calc("+percent(-shift)+" + 1px),transparent calc("+percent(-shift)+" + 1px) "+percent((scale==="day"?1:7)-shift)+")":
    lines.length?"linear-gradient(to right,"+lines.join(",")+")":"none";
  timeChart.style.setProperty("--date-grid",background);
}
function refreshViewport(){
  // A connected editor can resize before the host supplies its first schedule.
  if(!days||!timeChart.clientWidth)return;
  // Measure before redrawing the header, so each scroll needs one layout.
  const view=datesInView();
  timeChart.classList.toggle("scrolls",timeChart.scrollWidth>timeChart.clientWidth+1);
  timeChart.style.setProperty("--chart-width",timeChart.clientWidth+"px");
  timeChart.style.setProperty("--scroll-x",timeChart.scrollLeft+"px");
  refreshScale();
  refreshLinked(view);
}
timeChart.addEventListener("scroll",refreshViewport,{passive:true});
new ResizeObserver(refreshViewport).observe(get("scale"));
new ResizeObserver(refreshViewport).observe(timeChart);
// The first and last day in view. A zoomed chart shows part of its chosen range.
function datesInView(){
  const width=get("scale").getBoundingClientRect().width;
  if(!width)return [first,first+(days-1)*DAY].map(iso);
  const {scrollLeft,scrollWidth,clientWidth}=timeChart;
  const day=x=>first+Math.floor(x/width*days)*DAY;
  return [scrollLeft<1?first:day(scrollLeft),
    scrollLeft+clientWidth>scrollWidth-1?first+(days-1)*DAY:day(scrollLeft+width-scrollWidth+clientWidth)].map(iso);
}
// Links are not drawn as lines. Say when a bar in view has linked work outside those
// dates. Reviewed exports hold only approved links, and the portfolio holds none.
function refreshLinked([from,to]){
  for(const parts of rows.values()){
    const {links,name,placed:t}=parts;
    if(!links?.length)continue;
    const shown=t.start<=to&&t.end>=from;
    const earlier=shown?links.filter(other=>other.end<from):[],later=shown?links.filter(other=>other.start>to):[];
    const names=[["Earlier",earlier],["Later",later]].filter(([,items])=>items.length)
      .map(([label,items])=>label+": "+items.map(item=>item.name+" · "+rangeLabel(item)).join(", ")).join("\n");
    if(names===(parts.linked?.title??""))continue;
    parts.linked?.remove();
    delete parts.linked;
    parts.opener.removeAttribute("aria-description");
    if(!names)continue;
    const count=earlier.length+later.length;
    parts.linked=add(name,"span","linked",(earlier.length?"‹ ":"")+count+" linked"+(later.length?" ›":""));
    parts.linked.title=names;
    parts.opener.setAttribute("aria-description",names);
  }
}
function placeSchedule(parts,t){
  if(parts.segments){
    for(const segment of parts.segments)placeSchedule(segment,segment.task);
    return;
  }
  const {bar,when}=parts;
  const [raw,length]=t.start&&t.end?span(t.start,t.end):[0,0];
  const left=Math.max(0,raw),right=Math.min(days,raw+length);
  const visible=right>left;
  bar.hidden=!visible;
  const point=singleDay(t);
  // Keep a milestone whole on the first and last day. Labels clear it by the same amount.
  const clear=n=>point?"max(10px,"+percent(n)+")":percent(n);
  bar.style.left=point?"clamp(10px,"+percent(left+.5)+",calc(100% - 10px))":percent(right===days?days:left);
  bar.classList.toggle("atStart",!point&&left===0);
  bar.classList.toggle("atEnd",!point&&right===days);
  bar.style.width=point?"":percent(Math.max(0,right-left));
  bar.classList.toggle("cutStart",raw<0);
  bar.classList.toggle("cutEnd",raw+length>days);
  if(!when)return;
  parts.placed=t;
  parts.links=t.needs?tasks.filter(other=>t.needs.includes(other.id)||other.needs.includes(t.id)):[];
  parts.name.classList.toggle("hasLinks",parts.links.length>0);
  when.textContent=cloudRange(t);
  const before=visible&&left>days-right;
  const inside=visible&&right-left>days*.55;
  when.classList.toggle("inside",inside);
  when.style.left=inside?percent((left+right)/2):before?"":visible?"calc("+clear(right)+" + var(--date-gap,10px))":"8px";
  when.style.right=before&&!inside?"calc("+clear(days-left)+" + var(--date-gap,10px))":"";
  if(!visible&&length)when.textContent=(raw<0?"‹ ":"")+when.textContent+(raw>=days?" ›":"");
}
