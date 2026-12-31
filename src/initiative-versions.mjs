import {waitingIndex} from "./initiative-actions.mjs";
import {sectionNames,validatePlan} from "./plan.mjs";

// A version describes the work. Access, Team profiles, outreach records,
// automation state and file contents stay in their own current stores.
const brief=["name","objective","strategy","target"];
const select=(obj,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(obj,key)).map(key=>[key,obj[key]]));
export function versionSnapshot(plan){
  const items=plan.library?.items??[];
  return structuredClone({
    format:1,type:plan.type,brief:select(plan,[...brief,"month","endDate","domain","capabilities"]),
    sections:sectionNames(plan),tasks:plan.tasks,deliverables:plan.deliverables??[],
    decisions:plan.tabs?.find(tab=>tab.id==="custom-decisions")?.items??[],
    evidence:items.map(item=>select(item,["id","title","kind","section","folder","taskIds","digest","filename"]))
  });
}

const index=rows=>new Map(rows.map(row=>[row.id,row]));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function fields(before,after){
  const keys=new Set([...Object.keys(before),...Object.keys(after)]);
  return [...keys].filter(key=>key!=="id"&&!equal(before[key],after[key]))
    .map(key=>({key,before:before[key],after:after[key]}));
}

export function compareVersions(from,to){
  const changes=[];
  const record=(area,name,before,after,id)=>{
    const values=fields(before??{},after??{});
    if(values.length)changes.push({area,name,id,change:!before?"Added":!after?"Removed":"Changed",values});
  };
  record("Brief","Initiative",from.brief,to.brief);
  record("Sections","Section order",{sections:from.sections},{sections:to.sections});
  record("Decisions","Decisions tab",{items:from.decisions??[]},{items:to.decisions??[]});
  for(const area of ["tasks","deliverables","evidence"]){
    const old=index(from[area]),next=index(to[area]);
    for(const id of new Set([...old.keys(),...next.keys()])){
      const before=old.get(id),after=next.get(id),item=after??before;
      const label=area==="tasks"?(item.kind==="decision"?"Decision":"Task"):
        area==="deliverables"?"Deliverable":"Library";
      record(label,item.name??item.title??id,before,after,id);
    }
  }
  return changes;
}

// A new wait must be verifiable inside this initiative. Follow parent rollups
// as well as explicit links. External sources need a separate dependency review.
function checkRestoredLinks(live,next){
  const before=waitingIndex(live),after=waitingIndex(next);
  for(const [id,{local}] of after){
    const queue=[...local].filter(key=>!before.get(id).local.has(key));
    const seen=new Set();
    while(queue.length){
      const key=queue.pop();
      if(seen.has(key))continue;
      if(key===id||after.get(key).refs.length)throw Error("Unverified restored dependency.");
      seen.add(key);
      queue.push(...after.get(key).local);
    }
  }
}

// A reviewed restoration is a forward edit, never a replacement plan. Only
// move a task family together when all its members can safely move with it.
export function restoreScope(live,source){
  if(source.format!==1||source.type!==live.type)throw Error("Incompatible initiative version.");
  const old=index(source.tasks),groups=new Map(),fixed=new Set();
  const eligible=t=>t?.kind==="work"&&!t.retired&&t.status!=="Done"&&!t.cadence;
  const canRestore=(task,prior)=>eligible(task)&&eligible(prior)&&task.parentId===prior.parentId;
  for(const task of live.tasks){
    const prior=old.get(task.id),family=task.parentId??task.id;
    if(!canRestore(task,prior))fixed.add(family);
    else groups.set(family,prior.group);
  }
  const tasks=live.tasks.map(task=>{
    const family=task.parentId??task.id,prior=old.get(task.id);
    if(!canRestore(task,prior))return task;
    const group=fixed.has(family)?task.group:groups.get(family);
    // A later approval or other prerequisite must never be bypassed by restore.
    const needs=[...new Set([...task.needs,...prior.needs])];
    return {...task,group,needs,...select(prior,["name","start","end"])};
  });
  const sections=[...new Set([...source.sections,...sectionNames(live)])];
  const candidate={...live,...select(source.brief,brief),tasks,sections};
  // Refuse invalid dates, missing prerequisites, cycles and any recalculation
  // of existing progress. Do not normalize away unknown or unrelated fields.
  const checked=validatePlan(candidate,true);
  if(checked.tasks.some((t,i)=>fields(t,tasks[i]).length))throw Error("Task progress would change.");
  checkRestoredLinks(live,checked);
  return candidate;
}
