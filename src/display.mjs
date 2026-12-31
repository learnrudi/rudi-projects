// Keep saved plan types and links stable while presenting one name everywhere.
export const initiativeName=type=>type==="role"?"operation":type;
export function initiativeTitle(type){
  const name=initiativeName(type);
  return name[0].toUpperCase()+name.slice(1);
}
export const DAY = 86400000;
export function prerequisiteStatus(start,due,status,today){
  if(status==="Done")return "Complete";
  return due<today?"Overdue":start<=today?"Blocked":"Waiting";
}
export function iso(time) {
  return new Date(time).toISOString().slice(0,10);
}
export function bounds({month,endDate}) {
  if (typeof month!=="string" || !/^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(month))
    throw Error("Choose a starting month from 1900 through 2099.");
  const [year, n] = month.split("-").map(Number);
  const start=month+"-01";
  if(endDate===undefined)return [start,iso(Date.UTC(year,n+2,0))];
  if(typeof endDate!=="string"||!/^\d{4}-\d\d-\d\d$/.test(endDate)||endDate<start||
      endDate>"2100-02-28"||!Number.isFinite(Date.parse(endDate))||iso(Date.parse(endDate))!==endDate)
    throw Error("Choose a valid finish on or after the starting month.");
  return [start,endDate];
}
export const taskPriorities=["Urgent","High","Normal","Low"];
export function byPriority(a,b){
  return taskPriorities.indexOf(a.priority??"Normal")-taskPriorities.indexOf(b.priority??"Normal");
}
export function activeTasks(tasks){
  return tasks.filter(t=>!t.retired).sort(byPriority);
}
export const statuses = ["Planned","In progress","Blocked","Done"];
export const kinds = new Map([["work","Task"],["decision","Milestone"],["estimate","Estimate"],["meeting","Meeting"]]);
export function singleDay(task) {
  return task.kind==="decision" || task.kind==="meeting";
}
// Older plans use the first appearance of a task group to order their sections.
export function sectionNames(plan) {
  return [...new Set([...(plan.sections??[]),...plan.tasks.map(t=>t.group)])];
}
function luminance(hex) {
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)
    .map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b;
}
export function contrast(a,b) {
  const x=luminance(a)+.05,y=luminance(b)+.05;
  return Math.max(x,y)/Math.min(x,y);
}
// The first open item whose dependencies are done. `held` adds what these rows cannot show.
export function nextOpenTask(tasks,all=tasks,held=()=>false){
  const done=new Set(all.filter(t=>!t.retired&&t.status==="Done").map(t=>t.id));
  return tasks.filter(t=>!t.retired&&!["Done","Blocked"].includes(t.status)&&t.needs.every(id=>done.has(id))&&!held(t))
    .sort((a,b)=>byPriority(a,b)||a.start.localeCompare(b.start))[0];
}
export function memberTasks(plan,name){
  return activeTasks(plan.tasks).filter(t=>t.assignee.split(",").map(x=>x.trim()).includes(name));
}
