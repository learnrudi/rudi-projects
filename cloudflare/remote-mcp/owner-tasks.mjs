import {taskReport} from "../../src/task-manager.mjs";

// Only after the writable RUDI owner and Schedule checks. Never reuse this
// projection for a portal, Team inbox or shared portfolio row.
export function ownerTasks(row,data,{taskId,commentOffset=0}){
  const plan=JSON.parse(row.document);
  const report=taskReport(plan);
  const facts=new Map(report.tasks.map(item=>[item.id,item]));
  for(const item of data.items){
    const {needs,waitingFor,ready,commentCount,prerequisites=[]}=facts.get(item.id);
    Object.assign(item,{needs,waitingFor,ready,commentCount,prerequisites});
    if(taskId!==item.id)continue;
    const {notes,comments=[],completedOn,review}=plan.tasks.find(task=>task.id===taskId);
    const end=Math.max(0,comments.length-commentOffset);
    const start=Math.max(0,end-5);
    Object.assign(item,{notes,completedOn,review,
      children:plan.tasks.filter(task=>task.parentId===taskId).map(task=>task.id),
      comments:comments.slice(start,end).map(({text,at})=>({text,at})),
      nextCommentOffset:start?commentOffset+5:null});
  }
  return data;
}

// Preserve the exact existing note, even when a later update has to go to
// the comment history. The same revision and request receipt cover both.
export function withEvidence(plan,{appendNote,...input}){
  if(!appendNote)return input;
  const task=plan.tasks.find(item=>item.id===input.id);
  if(!task||input.notes!==undefined||task.kind!=="work")throw Error("Select one work item.");
  const notes=task.notes?task.notes+"\n"+appendNote:appendNote;
  if(notes.length<=2000)return {...input,notes};
  return {...input,comments:[...(task.comments??[]),{text:appendNote,at:new Date().toISOString()}]};
}
