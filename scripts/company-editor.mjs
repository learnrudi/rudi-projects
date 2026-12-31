import {readFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {page} from "../src/shell.mjs";
import {encodePlan} from "../src/plan.mjs";
import {initiativeName} from "../src/display.mjs";
import {demoEditor} from "./demo-page.mjs";
import {meetingFields} from "./company-meetings.mjs";

const read=file=>readFileSync(new URL(file,import.meta.url),"utf8");
export const plansTag='<script type="application/json" id="companyPlans">';

// Stop a release if the shared model would silently drop a field.
export function verifySamples(samples){
  const types=new Set();
  for(const {type,label,snapshot:{plan,version,edition}} of samples){
    if(type!==initiativeName(plan.type)||types.has(type)||!label?.trim()||
       !/^demo-[a-f0-9]{32}$/.test(edition)||!plan.branding?.name.endsWith(" · Demo"))
      throw Error("Expected a generated demo release");
    types.add(type);
    const copy=JSON.parse(encodePlan(plan,edition));
    copy.plan.tasks.forEach((task,index)=>Object.assign(task,meetingFields(plan.tasks[index])));
    if(copy.plan.tasks.some(t=>t.startTime))copy.version=copy.version===10?11:copy.version===8?9:7;
    if(version!==copy.version||!isDeepStrictEqual(copy.plan,plan))
      throw Error("Shared editor cannot preserve every field of "+type);
  }
}

// Build from the same current shell and public editor as the main gallery.
// Apply the standalone picker and version 7 support before inserting data.
export function companyEditor(){
  const theme=read("demo-completion.css")+"\n"+read("company-editor.css");
  let html=demoEditor(page({theme}),true);
  const script=["company-picker.mjs","company-meetings.mjs","demo-completion.mjs"].map(read).join("\n");
  if(/<\/script/i.test(script))throw Error("Unsafe company editor script");
  const module='<script type="module">';
  const changes=[
    ["<head>",'<head>\n<meta name="robots" content="noindex,nofollow,noarchive">'],
    [module,plansTag+"</script>"+module+"\n"+script+"\n"],
    ["const fields=scheduleFields(task,type);","const fields={...scheduleFields(task,type),...meetingFields(task)};"],
    ["if(task)return {...copy,group:source.group","if(task)return {...copy,...meetingFields(source),group:source.group"],
    ["planVersions=[1,2,3,4,5,6,8,10]","planVersions=[1,2,3,4,5,6,7,8,9,10,11]"],
    ["const version=hasTaskPlanning(valid)?10:","const version=valid.tasks.some(t=>t.startTime)?(hasTaskPlanning(valid)?11:hasTaskSources(valid)?9:7):hasTaskPlanning(valid)?10:"],
    ["if((version===10)!==hasTaskPlanning(valid))",'if(([7,9,11].includes(version))!==valid.tasks.some(t=>t.startTime))throw Error("Meeting times do not match the file version.");\n  if((version>=10)!==hasTaskPlanning(valid))'],
    ["version<10&&(version===8)", "version<10&&(version>=8)"],
    ["if(version<8&&(version===6)", "if(version<7&&(version===6)"],
    ["const {start,end}=taskDateFields(field,t);","const {start,end}=taskDateFields(field,t);\n  const readTimes=meetingTimeFields(fields,field,kind,t);"],
    ["const savedPlan=updateTask(base,task);","readTimes(task);\n    const savedPlan=updateTask(base,task);"],
    ["if(t.start===t.end)return cloudDate(t.start);",'if(t.start===t.end)return [cloudDate(t.start),meetingTimeLabel(t)].filter(Boolean).join(" · ");'],
    ["to.textContent=shortDate(t.end);",'to.textContent=shortDate(t.end);\n  if(t.startTime){add(from,"small","taskClock",meetingClock(t.startTime));add(to,"small","taskClock",meetingClock(t.endTime));}'],
    ['needs:[...needs],waitingFor,','needs:[...needs],waitingFor,...meetingFields(task),'],
    ['summary.dataset.kind=item.kind;', 'summary.dataset.kind=item.kind;\n      showCalendarClock(summary,item);'],
    ['const open=button(row,"calOpen","Open "+kinds.get(t.kind).toLowerCase()+" "+t.name,',
     'const time=meetingTimeLabel(t);\n  const open=button(row,"calOpen","Open "+kinds.get(t.kind).toLowerCase()+" "+t.name+(time?" · "+time:""),'],
    ['add(open,"small","calKind",kind);','add(open,"small","calKind",time||kind);'],
    ['[t.assignee||"Unassigned",rangeLabel(t)]','[t.assignee||"Unassigned",time?kind:rangeLabel(t)]'],
    ['Number(b.kind==="meeting")-Number(a.kind==="meeting")||',
     'Number(b.kind==="meeting")-Number(a.kind==="meeting")||(a.startTime??"24:00").localeCompare(b.startTime??"24:00")||']
  ];
  for(const [before,after] of changes){
    if(html.split(before).length!==2)throw Error("Check the shared company template at "+before);
    html=html.replace(before,()=>after);
  }
  return html;
}
