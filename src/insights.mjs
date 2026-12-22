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

// Keep the chart readable for both short schedules and multi-year projects.
function completionBins(){
  if(plan.type==="role")return roleBins();
  const range=bounds(plan);
  const done=tasks.filter(t=>t.status==="Done");
  const dates=done.map(t=>t.completedOn||t.end);
  const sorted=range.concat(dates).sort();
  const from=Date.parse(sorted[0]),to=Date.parse(sorted.at(-1));
  const monday=n=>n-(new Date(n).getUTCDay()+6)%7*DAY;
  const month=n=>new Date(n).getUTCFullYear()*12+new Date(n).getUTCMonth();
  const months=month(to)-month(from)+1;
  const weekly=to-from<=96*DAY;
  const stride=months<=14?1:months<=36?3:12*Math.ceil(months/168);
  const period=weekly?"week":stride===1?"month":stride===3?"quarter":stride===12?"year":stride/12+" years";
  const index=n=>weekly?Math.round((monday(n)-monday(from))/(7*DAY)):Math.floor(month(n)/stride);
  const start=index(from);
  const bins=Array.from({length:Math.round(index(to)-start)+1},(_,i)=>{
    const m=(start+i)*stride;
    const n=weekly?monday(from)+i*7*DAY:Date.UTC(Math.floor(m/12),m%12,1);
    const d=new Date(n);
    const label=weekly?monthShort.format(d)+" "+d.getUTCDate():stride===1?monthShort.format(d):
      stride===3?"Q"+(1+Math.floor(d.getUTCMonth()/3))+" ’"+String(d.getUTCFullYear()).slice(-2):String(d.getUTCFullYear());
    return {day:iso(n),label,count:0};
  });
  for(const date of dates)bins[Math.round(index(Date.parse(date))-start)].count++;
  return {bins,period,fallback:done.filter(t=>!t.completedOn).length};
}
function roleBins(){
  const start=chosenWeek||monday(bounds(plan)[0]);
  const end=chosenWeek?addDays(start,6):roleHorizon(plan,localDay());
  const span=(Date.parse(end)-Date.parse(start))/DAY+1;
  const stride=chosenWeek?1:7*Math.ceil(span/98);
  const bins=Array.from({length:Math.ceil(span/stride)},(_,i)=>{
    const day=addDays(start,i*stride);
    const label=chosenWeek?["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i]:
      stride===7?monthShort.format(Date.parse(day))+" "+Number(day.slice(-2)):monthShort.format(Date.parse(day))+" ’"+day.slice(2,4);
    return {day,label,count:0};
  });
  let fallback=0;
  for(const t of tasks){
    if(t.status!=="Done")continue;
    const idx=Math.floor((Date.parse(t.completedOn||t.end)-Date.parse(start))/(DAY*stride));
    if(!bins[idx])continue;
    bins[idx].count++;
    if(!t.completedOn)fallback++;
  }
  return {bins,period:chosenWeek?"day":stride===7?"week":stride/7+" weeks",fallback};
}
function completedChart(root){
  const card=add(root,"section","reportCard outputChart");
  const {bins,period,fallback}=completionBins();
  add(card,"h3","",/^\d/.test(period)?"Completed every "+period:"Completed by "+period);
  const bars=add(card,"div","doneChart");
  const max=Math.max(1,...bins.map(item=>item.count));
  const step=Math.ceil(bins.length/4);
  bins.forEach(({day,label,count},i)=>{
    const bar=add(bars,"div","dayBar");
    bar.title=shortDate(day)+" · "+count+" completed";
    bar.setAttribute("role","img");
    bar.setAttribute("aria-label",bar.title);
    const fill=add(bar,"div");
    if(count||plan.type==="role")add(fill,"b","",count);
    add(fill,"i").style.height=(74*count/max)+"%";
    const tick=chosenWeek||i===bins.length-1||i%step===0&&i+step*.66<bins.length;
    add(bar,"small","",tick?label:"");
  });
  add(card,"span","reportFoot",fallback?fallback+" dated by planned finish":
    tasks.some(t=>t.status==="Done")?"By completion date":"No completed tasks yet");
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
  add(card,"span","reportFoot","Only reviewed tasks count toward the rate.");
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
  for(const name of ["Assignee",groupName,"Role","People and agents"])add(picker,"option","",name);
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
    const key=reportGroup===groupName?t.group:reportGroup==="Role"?(t.lead||"No role"):
      reportGroup==="People and agents"&&t.assignee?ownerType(t.assignee):t.assignee||"Unassigned";
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(t);
  }
  if(!groups.size){add(block,"span","reportFoot","No tasks to report.");return}
  const table=add(block,"table");
  const head=add(add(table,"thead"),"tr");
  for(const text of [reportGroup==="People and agents"?"Type":reportGroup,"Done","Reviewed","Errors","Error rate"])add(head,"th","",text).scope="col";
  const body=add(table,"tbody");
  const parentIds=new Set(tasks.map(t=>t.parentId));
  for(const [name,list] of groups){
    const row=add(body,"tr");
    const cell=add(row,"th","",name);
    cell.scope="row";
    if(reportGroup==="Assignee"&&name!=="Unassigned")add(cell,"small","",ownerType(name));
    const stats=reviewStats(list.filter(t=>!parentIds.has(t.id)));
    for(const value of [list.filter(t=>t.status==="Done").length+" / "+list.length,stats.reviewed,stats.errors,rateLabel(stats.rate)])add(row,"td","",value);
  }
}
function outcomeChart(root,label,group){
  const col=add(root,"section","reportCard outcomeChart");
  add(col,"h3","",label);
  const total=Object.values(group).reduce((a,b)=>a+b,0);
  if(label==="Deliverable status"){
    const count=add(col,"span","metrics");
    add(count,"b","",String(total));
    count.append(total===1?" deliverable":" deliverables");
  }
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
    const row=button(list,"activityRow","Review "+t.name,()=>showTask(t));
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
  qualityChart(charts,data.quality??reviewStats(tasks));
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
