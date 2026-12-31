import {keepPrerequisites} from "../src/prerequisites.mjs";
import {retainTaskLinks,sectionNames} from "../src/plan.mjs";
import {DAY} from "../src/display.mjs";
import {visibleDocument,hasWorkView} from "./permissions.mjs";

const occurrence=/^(.+)-on-(\d{4}-\d\d-\d\d)$/;
const prefix=id=>id.slice(0,65);
const stoppedSeries=tasks=>new Set(tasks.filter(t=>t.retired&&t.cadence).map(t=>prefix(t.id)));

// The weekly editor generates missing dates on demand. Send only row positions
// and skipped day offsets, never the IDs or contents of withheld records.
export function memberSeries(document,visible){
  if(visible.type!=="role"||!visible.tasks.length)return "";
  const {tasks}=JSON.parse(document);
  const stopped=stoppedSeries(tasks),skips=new Map();
  const start=Date.parse(visible.month+"-01");
  for(const task of tasks){
    if(!task.retired)continue;
    const match=occurrence.exec(task.id);
    if(!match||!Number.isFinite(Date.parse(match[2])))continue;
    if(!skips.has(match[1]))skips.set(match[1],[]);
    skips.get(match[1]).push((Date.parse(match[2])-start)/DAY);
  }
  const limits=[];
  for(const [i,task] of visible.tasks.entries()){
    if(!task.cadence)continue;
    // Copies keep their own cadence for display, but never become origins.
    if(stopped.has(occurrence.exec(task.id)?.[1]))limits.push([i]);
    else if(skips.has(prefix(task.id)))limits.push([i,...skips.get(prefix(task.id))]);
  }
  return limits.length?' data-series-limits="'+JSON.stringify(limits)+'"':"";
}

// Apply the same owner-only boundary to every hosted editor and grant preview.
export function memberDocument(document,tabs){
  const visible=visibleDocument(document,tabs);
  if(!hasWorkView(tabs))return visible;
  const plan=JSON.parse(visible);
  plan.tasks=plan.tasks.filter(task=>!task.retired).map(({retirementHistory,...task})=>task);
  if(plan.library){
    plan.library=retainTaskLinks(plan.library,plan.tasks);
    // Older plans infer sections from tasks. A shared document still needs
    // its own location when the last task there is no longer visible.
    if(!plan.sections){
      const groups=new Set(sectionNames(plan));
      const count=groups.size;
      for(const item of plan.library.items)if(item.section)groups.add(item.section);
      if(groups.size>count)plan.sections=[...groups];
    }
  }
  return JSON.stringify(plan);
}

// Match the editor's single, in-place section rename. A move, reorder or
// deletion must not relabel unrelated private records. The member never
// supplies the hidden rows or document placements.
export function alignMemberSections(full,visible,input){
  if(!input.sections)return;
  const before=sectionNames(visible),after=input.sections;
  if(before.length!==after.length)return;
  const changed=before.filter((name,i)=>name!==after[i]);
  if(changed.length!==1)return;
  const from=changed[0],to=after[before.indexOf(from)];
  const groups=new Map(input.tasks.map(t=>[t.id,t.group]));
  if(groups.size!==visible.tasks.length||
    visible.tasks.some(t=>groups.get(t.id)!==(t.group===from?to:t.group)))return;
  for(const task of full.tasks)if(task.retired&&task.group===from)task.group=to;
  for(const plan of [full,visible]){
    for(const item of plan.library?.items??[])if(item.section===from)item.section=to;
  }
}

// A shared editor receives only the active schedule. The server keeps
// withdrawn rows, their links and the history of restored work.
export function mergeMemberTasks(saved,edited){
  const originals=new Map(saved.map(task=>[task.id,task]));
  const stopped=stoppedSeries(saved);
  // An old editor may generate new rows from surviving copies of a stopped series.
  const blocked=new Set(stopped);
  for(const task of saved)if(stopped.has(occurrence.exec(task.id)?.[1]))blocked.add(prefix(task.id));
  const kept=new Map();
  for(const task of edited){
    const prior=originals.get(task.id);
    if(prior?.retired||task.retired||task.retirementHistory)return;
    if(!prior&&blocked.has(occurrence.exec(task.id)?.[1]))return;
    if(task.sourceLabels&&JSON.stringify(task.sourceLabels)!==JSON.stringify(prior?.sourceLabels))return;
    if(prior?.sourceLabels)task.sourceLabels=prior.sourceLabels;
    if(prior?.retirementHistory)task.retirementHistory=prior.retirementHistory;
    kept.set(task.id,task);
  }
  const tasks=edited.slice();
  for(const [i,task] of saved.entries()){
    if(task.retired){
      const parent=kept.get(task.parentId);
      tasks.splice(i,0,parent?{...task,group:parent.group}:task);
    }else if(task.retirementHistory&&!kept.has(task.id))return;
  }
  return keepPrerequisites(saved,tasks,false);
}
