export const DAY = 86400000;
export function iso(time) {
  return new Date(time).toISOString().slice(0,10);
}
export function bounds({month}) {
  if (typeof month!=="string" || !/^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(month))
    throw Error("Choose a starting month from 1900 through 2099.");
  const [year, n] = month.split("-").map(Number);
  return [month + "-01", iso(Date.UTC(year,n+2,0))];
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
export function memberTasks(plan,name){
  return plan.tasks.filter(t=>t.assignee.split(",").map(x=>x.trim()).includes(name));
}
