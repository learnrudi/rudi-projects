import {hostedSpace} from "./workforce-work.mjs";
import {scope} from "./owner-scope.mjs";

// No client-supplied project names or statuses. Missing access is a hold.
// The write path also requires the same source revisions at commit time.
export async function hostedPrerequisites(db,email,row){
  const targets=new Set(JSON.parse(row.document).tasks.flatMap(t=>(t.prerequisites??[])
    .filter(ref=>ref.workspace===hostedSpace).map(ref=>"w-"+ref.project)));
  const guards=[],plans=new Map();
  if(targets.size){
    const {results}=await db.prepare("SELECT p.document,p.revision,p.slug"+scope+
      " AND p.slug IN (SELECT value FROM json_each(?))").bind(email,JSON.stringify([...targets])).all();
    for(const {slug,revision,document} of results){
      const plan=JSON.parse(document);
      plans.set(slug,{name:plan.name,revision,tasks:new Map(plan.tasks.map(t=>[t.id,t]))});
      guards.push(db.prepare("INSERT INTO workspace_preconditions(valid) SELECT EXISTS(SELECT 1"+scope+
        " AND p.slug=? AND p.revision=?)").bind(email,slug,revision));
    }
  }
  const checkedAt=new Date().toISOString();
  function read(ref){
    const plan=ref.workspace===hostedSpace?plans.get("w-"+ref.project):null;
    const task=plan?.tasks.get(ref.task);
    if(task)return {projectName:plan.name,name:task.name,kind:task.kind,status:task.status,
      owner:task.assignee,start:task.start,due:task.end,revision:plan.revision,checkedAt};
  }
  return {read,guards};
}
