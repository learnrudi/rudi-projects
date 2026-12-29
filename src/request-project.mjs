import {createPlan,validatePlan} from "./plan.mjs";
import {requestSchedule} from "./request-files.mjs";

// Freeze a private snapshot. The original run and all later workflow versions
// stay in the Operation. Never transfer memberships, grants or credentials.
export function requestProject(operation,run,source,hosted=false){
  const {name}=run.project;
  const supervisor=operation.team.find(m=>m.type==="agent"&&m.skills?.split(" · ").includes("rudi-initiative-manager"))?.supervisor;
  if(!supervisor||!operation.team.some(m=>m.name===supervisor&&m.type==="human"))throw Error("Confirm a supervisor before promotion.");
  const plan=createPlan(name,run.history[0].at.slice(0,7),"project",supervisor);
  const dates=requestSchedule(run);
  plan.objective=("Follow up on "+run.input.replace(/\s+/g," ")).slice(0,600);
  plan.strategy=("Source Operation · "+operation.name+" · "+source+" · Run "+run.id).slice(0,600);
  if(hosted)plan.links=[{id:"source",title:"Source Operation",url:"https://workspace.learnrudi.com/workspace/plans/"+source+"#tasks",description:"Original request "+run.id}];
  const library={items:[],folders:["Request evidence"],taskLinks:[]};
  plan.tasks=run.steps.map(s=>{
    const {start,end}=dates.get(s.key);
    const id=crypto.randomUUID();
    const filename=s.file?.filename??s.key+".txt";
    const item={id,title:s.name,folder:"Request evidence",filename};
    if(hosted){
      const {size,digest}=s.file??{size:new TextEncoder().encode(s.result).length,digest:s.digest};
      Object.assign(item,{storedBytes:size,digest});
    }else item.data=s.file?.base64??btoa(String.fromCharCode(...new TextEncoder().encode(s.result)));
    library.items.push(item);
    library.taskLinks.push({documentId:id,taskId:s.key});
    return {id:s.key,kind:"work",group:"Completed request",name:s.name,start,end,needs:s.needs,
      status:"Done",lead:"",assignee:"",notes:(s.assignee+"\n"+s.result).slice(0,2000)};
  });
  plan.endDate=plan.tasks.map(t=>t.end).sort().at(-1);
  plan.tasks.push({id:crypto.randomUUID(),kind:"work",group:"Next steps",name:"Review the project scope",
    start:plan.endDate,end:plan.endDate,needs:[],status:"Planned",assignee:"",lead:"",notes:"Review the source evidence and plan the next phase."});
  return validatePlan({...plan,library});
}
