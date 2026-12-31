import {DAY,iso,bounds} from "./display.mjs";

export const cadences=new Map([["weekdays","Every weekday"],["weekly","Every week"],["monthly","Last weekday of the month"]]);
export const reviewOptions=[["","Not reviewed"],["correct","Correct"],["error","Error found"]];

const finalDay=Date.parse("9999-12-31");
export const addDays=(date,n)=>iso(Math.min(finalDay,Date.parse(date)+n*DAY));
const weekday=date=>new Date(date).getUTCDay();
export const monday=date=>addDays(date,-((weekday(date)+6)%7));

export function scheduleFields(item,type){
  if(item.cadence===undefined)return {};
  if(type!=="role"||!cadences.has(item.cadence))throw Error("Choose a valid operation schedule.");
  const fields={cadence:item.cadence};
  if(item.repeatFrom!==undefined){
    if(typeof item.repeatFrom!=="string"||!/^\d{4}-\d\d-\d\d$/.test(item.repeatFrom)||!Number.isFinite(Date.parse(item.repeatFrom))||
      iso(Date.parse(item.repeatFrom))!==item.repeatFrom)throw Error("Choose a valid recurrence date.");
    fields.repeatFrom=item.repeatFrom;
  }
  return fields;
}

function lastWeekday(date){
  const next=addDays(date,weekday(date)===5?3:1);
  return weekday(date)%6!==0 && next.slice(0,7)!==date.slice(0,7);
}

// A role has a start date and no project deadline. Keep project and campaign limits intact.
export function workBounds(plan){
  const [start,end]=bounds(plan);
  return [start,plan.type==="role"?"9999-12-31":end];
}

export function localDay(now=new Date()){
  return iso(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()));
}

export function roleHorizon(plan,focus){
  let end=bounds(plan)[1];
  if(plan.type!=="role")return end;
  const include=date=>{if(date&&date>end)end=date};
  include(focus);
  for(const t of plan.tasks)if(!t.retired){include(t.end);include(t.completedOn)}
  for(const d of plan.deliverables)include(d.due);
  for(const tab of plan.tabs||[])for(const item of tab.items||[])include(item.date);
  return end;
}

function repeatDate(cadence,date,anchor){
  if(cadence==="weekly")return weekday(date)===weekday(anchor);
  if(cadence==="weekdays")return weekday(date)%6!==0;
  return lastWeekday(date);
}
function copyFor(source,task,date){
  const id=source.id.slice(0,65)+"-on-"+date;
  const copy={id,name:source.name,status:"Planned",cadence:source.cadence,notes:""};
  if(task)return {...copy,group:source.group,kind:source.kind,assignee:source.assignee,lead:source.lead,
    ...(source.sourceLabels?{sourceLabels:{...source.sourceLabels}}:{}),
    ...(source.sources?{sources:source.sources}:{}),start:date,end:date,needs:[]};
  return {...copy,due:date,owner:source.owner,criteria:source.criteria,link:""};
}

// Bind page-only exceptions to visible rows once, before a local reorder.
// A row with no offsets is a saved occurrence that cannot start a new series.
export function readSeriesLimits(plan,encoded){
  if(!encoded)return;
  const start=Date.parse(plan.month+"-01");
  const limits=new Map(JSON.parse(encoded).map(([i,...days])=>[plan.tasks[i].id,new Set(days)]));
  return (row,date)=>{
    const days=limits.get(row.id);
    return !days||days.size>0&&!days.has((Date.parse(date)-start)/DAY);
  };
}

// Old saved roles have a cadence on both the original and its dated copies.
// Use the same stable IDs so a moved, edited or completed copy always wins.
function seriesCopies(rows,task,from,through,onCopy,allowCopy){
  const ids=new Set(rows.map(row=>row.id));
  const seeds=new Set(rows.filter(row=>row.cadence).map(row=>row.id.slice(0,65)));
  const extra=[];
  for(const row of rows){
    if(!row.cadence||row.retired)continue;
    const copy=/^(.+)-on-\d{4}-\d\d-\d\d$/.exec(row.id);
    if(copy&&seeds.has(copy[1]))continue;
    const anchor=row.repeatFrom||(task?row.start:row.due);
    if(!anchor||anchor>=through)continue;
    const start=anchor<from?from:addDays(anchor,1);
    for(let date=start;date<=through;date=addDays(date,1)){
      if(repeatDate(row.cadence,date,anchor)){
        const next=copyFor(row,task,date);
        if(!ids.has(next.id)&&(!allowCopy||allowCopy(row,date))){
          onCopy?.(row.id,next.id);
          extra.push(next);
          ids.add(next.id);
        }
      }
      if(date===through)break;
    }
  }
  return extra.length?[...rows,...extra]:rows;
}

// Copy the selected reference material, never other attachments such as last week's results.
function recurringTasks(plan,rows,from,through,allowCopy){
  const byTask=new Map(),added=[];
  for(const link of plan.library?.taskLinks??[]){
    if(!link.source)continue;
    if(!byTask.has(link.taskId))byTask.set(link.taskId,[]);
    byTask.get(link.taskId).push(link);
  }
  const tasks=seriesCopies(rows,true,from,through,(id,taskId)=>{
    for(const link of byTask.get(id)??[])added.push({...link,taskId});
  },allowCopy);
  if(tasks===plan.tasks)return plan;
  if(!added.length)return {...plan,tasks};
  return {...plan,tasks,library:{...plan.library,taskLinks:plan.library.taskLinks.concat(added)}};
}

// Look up one week at a time. Browsing never appends unbounded future rows to storage.
export function scheduledWeek(plan,week,allowCopy){
  if(plan.type!=="role"||!week)return plan;
  const end=addDays(week,6);
  const next=recurringTasks(plan,plan.tasks,week,end,allowCopy);
  const deliverables=seriesCopies(plan.deliverables,false,week,end);
  return deliverables===plan.deliverables?next:{...next,deliverables};
}

export function scheduleSeries(plan,key,id,cadence,allowCopy){
  if(!cadence)return plan;
  if(plan.type!=="role"||!cadences.has(cadence)||!["tasks","deliverables"].includes(key))
    throw Error("Choose a valid operation schedule.");
  const rows=plan[key],source=rows.find(item=>item.id===id);
  if(!source||source.cadence)throw Error("This schedule already exists or the item is missing.");
  const task=key==="tasks";
  if(task&&(source.start!==source.end||source.parentId||source.needs.length||source.prerequisites||source.hiddenPrerequisites||rows.some(t=>t.parentId===id)))
    throw Error("Repeat a one-day task without dependencies or subtasks.");
  const [first,last]=workBounds(plan),start=task?source.start:source.due;
  if(!start||start<first||start>last)throw Error("Choose a date within the operation schedule.");
  const seeded=rows.map(row=>row===source?{...row,cadence,repeatFrom:start}:row);
  // Pre-fill the initial schedule for existing consumers. Later weeks use the same rule.
  if(task)return recurringTasks(plan,seeded,start,bounds(plan)[1],allowCopy);
  return {...plan,[key]:seriesCopies(seeded,false,start,bounds(plan)[1])};
}

export function weekStarts(plan,focus){
  const weeks=[],start=monday(bounds(plan)[0]),end=roleHorizon(plan,focus);
  for(let day=start;day<=end;day=addDays(day,7)){
    weeks.push(day);
    if(day>="9999-12-25")break;
  }
  return weeks;
}

export function roleWindow(plan,week,allowCopy){
  if(plan.type!=="role"||!week)return plan;
  plan=scheduledWeek(plan,week,allowCopy);
  const last=addDays(week,6);
  const pending=item=>!item.cadence||item.status!=="Planned";
  // A late completion belongs to one week. Older views retain its last open status.
  const selected=plan.tasks.filter(t=>{
    if(t.retired)return false;
    if(t.status!=="Done")return t.start<=last&&(t.end>=week||pending(t));
    const closed=t.completedOn||t.end;
    if(closed<week)return false;
    return closed<=last||t.start<=last;
  });
  const parents=new Set(selected.map(t=>t.parentId).filter(Boolean));
  const tasks=[...new Set([...selected,...plan.tasks.filter(t=>parents.has(t.id))])].map(t=>{
    if(t.status!=="Done"||(t.completedOn||t.end)<=last)return t;
    return {...t,status:t.lastOpen||"Planned",review:undefined};
  });
  tasks.sort((a,b)=>a.start.localeCompare(b.start));
  const deliverables=plan.deliverables.filter(d=>!d.due||
    (d.due<=last&&(d.due>=week||(d.status!=="Accepted"&&pending(d)))));
  return {...plan,tasks,deliverables};
}

export function reviewStats(tasks){
  const parents=new Set(tasks.map(t=>t.parentId).filter(Boolean));
  const done=tasks.filter(t=>t.status==="Done"&&!parents.has(t.id));
  const reviewed=done.filter(t=>t.review);
  const errors=reviewed.filter(t=>t.review==="error").length;
  const rate=reviewed.length?100*errors/reviewed.length:null;
  return {completed:done.length,reviewed:reviewed.length,errors,rate};
}
