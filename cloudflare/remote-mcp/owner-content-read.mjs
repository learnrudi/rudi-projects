import {outreachReads,readOutreach} from "./outreach.mjs";
import {analytics,enabled,recordFields} from "../../src/plan.mjs";
import {documents} from "../../src/workspace-documents.mjs";
import {availableTabs} from "../permissions.mjs";
import {agentDetails} from "./owner-team.mjs";
import {hasOutputs} from "./owner-content.mjs";

const pick=(row,keys)=>Object.fromEntries(keys.filter(k=>typeof row[k]==="string").map(k=>[k,row[k]]));
const unavailable={error:"Initiative or view unavailable."};

function outputs(plan,tabs,{recordId,status,query,offset=0,limit=10}){
  if(!hasOutputs(plan,tabs))return unavailable;
  const fields=["id",...recordFields.deliverable];
  const matches=(plan.deliverables??[]).filter(item=>
    (!recordId||item.id===recordId)&&(!status||item.status===status)&&
    (!query||fields.some(key=>item[key]?.toLowerCase().includes(query.toLowerCase()))));
  return {offset,total:matches.length,items:matches.slice(offset,offset+limit).map(item=>pick(item,fields))};
}

function ownedRecords(plan,tabs,name){
  const owned=[];
  const collect=key=>{
    for(const row of plan[key]??[])if(row.owner===name)owned.push({id:row.id,name:row.name});
  };
  if(hasOutputs(plan,tabs))collect("deliverables");
  if(enabled(plan,"prospects")&&(tabs.includes("prospects")||tabs.includes("pipeline")))collect("prospects");
  return owned;
}

// Keep the local arithmetic, but never count rows behind a disabled view.
function visibleAnalytics(plan,view){
  const tabs=availableTabs(plan);
  if(!view.schedule||!tabs.includes("analytics"))return unavailable;
  const outputs=hasOutputs(plan,tabs);
  const outreach=enabled(plan,"outreach");
  const people=outreach&&(tabs.includes("prospects")||tabs.includes("pipeline"));
  const drafts=outreach&&tabs.includes("sequences");
  const result=analytics({...plan,capabilities:[...(outputs?["deliverables"]:[]),...(people||drafts?["outreach"]:[])],
    deliverables:outputs?plan.deliverables??[]:[],prospects:people?plan.prospects??[]:[],sequences:drafts?plan.sequences??[]:[]});
  if(!people)for(const key of ["prospects","companies","waves"])delete result[key];
  if(!tabs.includes("pipeline"))delete result.stages;
  if(!drafts)delete result.sequences;
  if(!drafts||!people)delete result.withDrafts;
  return result;
}

// Never widen a shared, portal or original-plan projection. Detail fields
// are opt-in even for owners so ordinary lists stay suitable for handoffs.
export function ownerContent(row,view,name,args,data){
  if(outreachReads.includes(name)){
    const page=readOutreach(JSON.parse(row.document),name,args,true);
    return page?{id:row.id,...page}:unavailable;
  }
  if(!["initiatives_analytics","initiatives_connections","deliverables_list","projects_read","projects_documents","projects_team","teams_inbox"].includes(name))return data;
  const plan=JSON.parse(row.document);
  if(name==="initiatives_analytics")return {id:row.id,...visibleAnalytics(plan,view)};
  if(name==="initiatives_connections")return {connections:{connectors:plan.connections?.connectors??"",sources:plan.connections?.sources??""}};
  if(name==="deliverables_list")return outputs(plan,availableTabs(plan),args);
  if(!data)return;
  if(name==="projects_read"){
    if(args.includeLinks)data.links=(plan.links??[]).map(row=>pick(row,["id","title","description","url"]));
    if(view.library&&plan.library?.folders?.length)data.folders=plan.library.folders;
  }
  if(name==="projects_documents"&&view.library&&view.schedule)return documents(plan,args);
  if(name==="projects_team"&&args.memberName&&view.team){
    const member=view.people.find(m=>m.name===args.memberName&&(!args.type||m.type===args.type));
    if(!member||args.offset)return unavailable;
    const saved=plan.team.find(m=>m.name===member.name);
    const extra=member.type==="agent"?pick(saved,agentDetails):{};
    return {offset:0,total:1,items:[{...member,...extra}]};
  }
  if(name==="teams_inbox"&&view.team&&view.schedule){
    data.objective=plan.objective;
    data.owned=ownedRecords(plan,availableTabs(plan),args.name);
  }
  return data;
}
