import {builtInTabs,enabled,validatePlan} from "../src/plan.mjs";
import {versionAccess,header,catalog,menuData} from "./version-index.mjs";
import {versionsInstalled} from "./initiative-versions.mjs";

// Use the usual viewer with a deliberately smaller set of tabs. Only the
// snapshot supplies content. Never fill missing history from today's document.
export function savedPlan(snapshot){
  const {format,brief,type,sections,tasks,deliverables,decisions=[]}=snapshot;
  if(format!==1)throw Error("Unknown saved version.");
  const plan={...brief,type,sections,tasks,team:[]};
  if(enabled(plan,"deliverables")){
    plan.deliverables=deliverables;
    // Record validation requires these display names. No Team permissions,
    // directory IDs, role descriptions or sign-in links are carried over.
    const names=new Set(deliverables.map(d=>d.owner).filter(Boolean));
    plan.team=Array.from(names,name=>({name,type:"human",role:""}));
  }
  const milestones=tasks.filter(t=>!t.retired&&t.kind==="decision").map(t=>({
    name:t.name,date:t.end,notes:t.notes,done:t.status==="Done"
  }));
  const items=[...decisions,...milestones];
  plan.tabs=builtInTabs(plan);
  const tabs=["overview","gantt","tasks"];
  if(items.length){
    plan.tabs.push({id:"custom-decisions",name:"Decisions",visible:true,items});
    tabs.push("custom-decisions");
  }
  if(enabled(plan,"deliverables"))tabs.push("deliverables");
  return {plan:validatePlan(plan),grant:{tabs,first:"overview",role:"viewer"}};
}

export async function versionMenu(db,actor,slug,number=0){
  const session=db.withSession("first-primary");
  if(!await versionsInstalled(session))return;
  const queries=[
    session.prepare(header+" FROM projects WHERE "+versionAccess).bind(slug,actor.email),
    session.prepare(catalog).bind(actor.sub,slug,actor.email)
  ];
  if(number)queries.push(session.prepare("SELECT snapshot FROM initiative_version_records WHERE project IN (SELECT slug FROM projects WHERE "+
    versionAccess+") AND number=?").bind(slug,actor.email,number));
  const [check,list,record]=await session.batch(queries);
  const row=check.results[0];
  if(!row||number&&(!record.results.length||number<=row.trash))return;
  const menu=await menuData(slug,actor,row,list.results);
  if(!number)return {number,...menu};
  return {number,...menu,...savedPlan(JSON.parse(record.results[0].snapshot))};
}
