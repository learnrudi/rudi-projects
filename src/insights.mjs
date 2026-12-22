// Editor-only charts. Counts remain available as text for keyboard and screen reader users.
const taskTones={"Done":"#177f74","In progress":"#4779bb","Blocked":"#ca5639","Planned":"#d7d3cb"};
const rateLabel=rate=>rate===null?"—":Number(rate.toFixed(1))+"%";
function statusChart(root,data){
  const card=add(root,"section","reportCard");
  add(card,"h3","","Task status");
  const chart=add(card,"div","statusChart");
  const total=tasks.length;
  const pie=add(chart,"div","taskPie");
  pie.setAttribute("aria-hidden","true");
  const legend=add(chart,"div","chartKey");
  let angle=0;
  const stops=[];
  for(const [label,color] of Object.entries(taskTones)){
    const value=data.tasks[label];
    if(value){
      const end=angle+360*value/total;
      stops.push(color+" "+angle+"deg "+end+"deg");
      angle=end;
    }
    const line=add(legend,"div","keyLine");
    add(line,"i").style.background=color;
    add(line,"span","",label);
    add(line,"b","",value);
  }
  if(total)pie.style.background="conic-gradient("+stops.join(",")+")";
  const center=add(pie,"div");
  const percent=total?Math.round(100*data.tasks.Done/total)+"%":"—";
  add(center,"b","",percent);
  add(center,"small","","complete");
  add(card,"span","reportFoot",total?data.tasks.Done+" of "+total+" tasks complete":"No scheduled tasks");
}

// Keep the complete recorded history in the chart without a bar for every past week.
function activityPeriods(){
  if(chosenWeek){
    const days=Array.from({length:7},(_,i)=>addDays(chosenWeek,i));
    return {unit:"day",dates:days,key:date=>date};
  }
  const start=monday(bounds(plan)[0]);
  const end=roleHorizon(plan,plan.type==="role"?localDay():undefined);
  const count=Math.floor((Date.parse(end)-Date.parse(start))/(7*DAY))+1;
  const step=Math.ceil(count/14);
  const width=step*7*DAY;
  const base=Date.parse(start);
  const dates=Array.from({length:Math.ceil(count/step)},(_,i)=>iso(base+i*width));
  return {unit:step===1?"week":step+" weeks",dates,key:date=>iso(base+Math.floor((Date.parse(date)-base)/width)*width)};
}

function completedChart(root){
  const card=add(root,"section","reportCard outputChart");
  const weekly=Boolean(chosenWeek);
  const periods=activityPeriods();
  add(card,"h3","",periods.unit.includes(" ")?"Completions per "+periods.unit:"Completed by "+periods.unit);
  const dates=periods.dates;
  const values=new Map(dates.map(day=>[day,0]));
  let fallback=0;
  for(const item of plan.tasks){
    if(item.status!=="Done")continue;
    const day=item.completedOn||item.end;
    const key=periods.key(day);
    if(!values.has(key))continue;
    if(!item.completedOn)fallback++;
    values.set(key,values.get(key)+1);
  }
  const bars=add(card,"div","doneChart");
  const max=Math.max(1,...values.values());
  const labels=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
  dates.forEach((day,i)=>{
    const n=values.get(day);
    const bar=add(bars,"div","dayBar");
    const description=shortDate(day)+", "+day.slice(0,4)+" · "+n+" completed";
    bar.title=description;
    bar.setAttribute("aria-label",description);
    const fill=add(bar,"div");
    add(fill,"b","",n);
    add(fill,"i").style.height=(76*n/max)+"%";
    const dateLabel=periods.unit.includes(" ")?monthShort.format(Date.parse(day))+" ’"+day.slice(2,4):shortDate(day);
    add(bar,"small","",weekly?labels[i]:i%3===0?dateLabel:"");
  });
  const sum=[...values.values()].reduce((a,b)=>a+b,0);
  add(card,"span","reportFoot",sum+" completed"+(weekly?" this week":" in the schedule")+
    (fallback?" · "+fallback+" dated by planned finish":" · By completion date"));
}

function qualityChart(root,stats){
  const card=add(root,"section","reportCard qualityChart");
  add(card,"h3","","Error rate");
  const rate=add(card,"div","errorRate",rateLabel(stats.rate));
  rate.dataset.state=stats.errors?"errors":"clear";
  add(card,"div","rateDetail",stats.reviewed?stats.errors+" with errors out of "+stats.reviewed+" reviewed":"No tasks reviewed");
  const coverage=add(card,"div","reviewCoverage");
  const bar=add(coverage,"progress");
  bar.setAttribute("aria-label","Reviewed tasks");
  bar.max=stats.completed||1;
  bar.value=stats.reviewed;
  add(coverage,"small","",stats.reviewed+" of "+stats.completed+" completed tasks reviewed");
  add(card,"span","reportFoot","Blocked and unchecked tasks are excluded.");
}

function ownerType(names){
  const kinds=new Set(names.split(",").map(name=>plan.team.find(m=>m.name===name.trim())?.type));
  if(kinds.size>1)return "Shared";
  const [type]=kinds;
  return type==="human"?"Human":type==="agent"?"Agent":"Other";
}
let reportGroup="Assignee";
function contributionTable(root){
  const block=add(root,"section","reportCard contributions");
  const controls=add(block,"div","breakdown");
  add(controls,"h3","","Work by");
  const picker=add(controls,"select");
  picker.setAttribute("aria-label","Group work by");
  const groupName=plan.type==="role"?"Responsibility":"Section";
  for(const name of ["Assignee",groupName,"People and agents"])add(picker,"option","",name);
  picker.value=reportGroup;
  picker.onchange=()=>{
    reportGroup=picker.value;
    results.replaceChildren();
    groupRows(results,groupName);
  };
  const results=add(block,"div");
  groupRows(results,groupName);
}
function groupRows(block,groupName){
  const groups=new Map();
  for(const t of tasks){
    const key=reportGroup===groupName?t.group:
      reportGroup==="People and agents"&&t.assignee?ownerType(t.assignee):t.assignee||"Unassigned";
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(t);
  }
  if(!groups.size){add(block,"span","reportFoot","No tasks to report.");return}
  const table=add(block,"table");
  const head=add(add(table,"thead"),"tr");
  for(const text of [reportGroup==="People and agents"?"Type":reportGroup,"Done","Reviewed","Errors","Error rate"])add(head,"th","",text).scope="col";
  const body=add(table,"tbody");
  for(const [name,list] of groups){
    const row=add(body,"tr");
    const cell=add(row,"th","",name);
    cell.scope="row";
    if(reportGroup==="Assignee"&&name!=="Unassigned")add(cell,"small","",ownerType(name));
    const stats=reviewStats(list);
    for(const value of [stats.completed+" / "+list.length,stats.reviewed,stats.errors,rateLabel(stats.rate)])add(row,"td","",value);
  }
}
function outcomeChart(root,label,group){
  const col=add(root,"section","reportCard outcomeChart");
  add(col,"h3","",label);
  const total=Object.values(group).reduce((a,b)=>a+b,0);
  if(!total){add(col,"span","reportFoot","No records yet.");return}
  for(const [k,v] of Object.entries(group)){
    const row=add(col,"div","metricRow");
    add(row,"span","",k||"No wave");
    const bar=add(row,"progress");
    bar.max=total;bar.value=v;bar.setAttribute("aria-label",k||"No wave");
    add(row,"b","",String(v));
  }
}
function reviewList(root){
  const parents=new Set(plan.tasks.map(t=>t.parentId));
  const done=tasks.filter(t=>t.status==="Done"&&!parents.has(t.id));
  if(!done.length)return;
  const outcomes=new Map(reviewOptions);
  const list=add(root,"details","reviewList");
  add(list,"summary","","Review completed tasks · "+done.filter(t=>!t.review).length+" unchecked");
  for(const t of done){
    const row=action(list,"",()=>showTask(t),"activityRow");
    add(row,"b","",t.name);
    add(row,"span","",t.assignee||"Unassigned");
    add(row,"span","",shortDate(t.completedOn||t.end));
    add(row,"span","",outcomes.get(t.review||""));
  }
}
function drawAnalytics(root){
  const data=analytics(scopedPlan);
  const report=add(root,"div","analyticsReport");
  const charts=add(report,"div","reportCharts");
  statusChart(charts,data);
  completedChart(charts);
  qualityChart(charts,data.quality);
  reviewList(report);
  const detail=add(report,"div","reportDetails");
  contributionTable(detail);
  if(plan.type==="campaign"){
    outcomeChart(detail,"Current pipeline",data.stages);
    outcomeChart(detail,"Prospects by wave",data.waves);
    drawMetrics(report);
  }else outcomeChart(detail,"Deliverable status",data.states);
  drawActivity(report);
}
