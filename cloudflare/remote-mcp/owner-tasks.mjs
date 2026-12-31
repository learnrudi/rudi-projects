import {taskReport} from "../../src/task-manager.mjs";

// Only after the writable RUDI owner and Schedule checks. Never reuse this
// projection for a portal, Team inbox or shared portfolio row.
export function ownerTasks(row,data,{taskId,commentOffset=0},{read,publicRef}){
  const plan=JSON.parse(row.document);
  const report=taskReport(plan,new Date(),read);
  const facts=new Map(report.tasks.map(item=>[item.id,item]));
  for(const item of data.items){
    if(item.retired)item.ready=false;
    else{
      const {needs,waitingFor,ready,commentCount,prerequisites=[]}=facts.get(item.id);
      Object.assign(item,{needs,waitingFor,ready,commentCount,prerequisites:prerequisites.map(publicRef)});
    }
    if(taskId!==item.id)continue;
    const {notes,comments=[],completedOn,review,lead,sources,sourceLabels,retired,retirementHistory}=plan.tasks.find(task=>task.id===taskId);
    const end=Math.max(0,comments.length-commentOffset);
    if(retired)Object.assign(item,{retirement:retired,commentCount:comments.length});
    if(retirementHistory)item.retirementHistory=retirementHistory;
    const start=Math.max(0,end-5);
    Object.assign(item,{notes,completedOn,review,lead,sources,sourceLabels,
      children:plan.tasks.filter(task=>!task.retired&&task.parentId===taskId).map(task=>task.id),
      comments:comments.slice(start,end).map(({text,at})=>({text,at})),
      nextCommentOffset:start?commentOffset+5:null});
  }
  return data;
}

// Both direct comments and overflowing notes append a server-stamped entry.
// Never accept a caller-supplied comment history, author or timestamp.
export function withEvidence(plan,{appendNote,comment,...input}){
  if(!appendNote&&!comment)return input;
  const task=plan.tasks.find(item=>item.id===input.id);
  if(appendNote){
    if(!task||input.notes!==undefined||task.kind!=="work")throw Error("Select one work item.");
    const notes=task.notes?task.notes+"\n"+appendNote:appendNote;
    if(notes.length<=2000)return {...input,notes};
  }
  const entry={text:comment??appendNote,at:new Date().toISOString()};
  return {...input,comments:[...(task?.comments??[]),entry]};
}
