import {sectionNames} from "../../src/display.mjs";
import {taskReport} from "../../src/task-manager.mjs";
import {availableTabs} from "../permissions.mjs";
import {scope} from "./owner-scope.mjs";
import {capabilitiesFor} from "../../src/plan.mjs";
import {portfolioScope,validPortfolioSlug,lifecycleColumn,initiativeStatus} from "../initiative-status.mjs";
import {projectView,readProject} from "./reads.mjs";
import {hostedPrerequisites} from "./owner-prerequisites.mjs";
import {ownerTasks} from "./owner-tasks.mjs";
import {ownerContent} from "./owner-content-read.mjs";
import {nativeContent,hasOutputs} from "./owner-content.mjs";
import {currentVersion} from "./owner-versions.mjs";
import {inbox} from "./owner-team.mjs";

// The owner endpoint authenticates the RUDI workspace owner. Per-plan access
// can still be limited to a viewer or contributor with only selected tabs.
const from=` FROM projects p JOIN plan_ids i ON i.project=p.slug
  JOIN members m ON m.project=p.slug
  LEFT JOIN workspace_unit_settings us ON us.owner=m.email AND us.enabled=1 AND m.role='owner'
  LEFT JOIN workspace_unit_plans up ON up.owner=us.owner AND up.project=p.slug
  LEFT JOIN workspace_units u ON u.owner=us.owner AND u.id=up.unit_id
  LEFT JOIN project_tab_access a ON a.project=p.slug AND a.email=m.email
  LEFT JOIN original_tab_layouts l ON l.project=p.slug
  LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email
  WHERE ${portfolioScope}`;
const columns=`SELECT i.plan_uuid AS id,p.slug,p.client,p.revision,m.role,a.tabs,l.layout AS originalLayout,
  us.enabled AS unitsEnabled,up.unit_id AS unitId,up.revision AS assignment,u.name AS unitName,
  s.member AS linkedMember,${lifecycleColumn},
  (m.role='owner' AND p.client='rudi-online' AND NOT EXISTS
    (SELECT 1 FROM workspace_client_plans c WHERE c.project=p.slug AND c.client_id IS NOT NULL)) AS writable,`;
const summary=`json_object('name',p.document->>'$.name','type',p.document->>'$.type',
  'month',p.document->>'$.month','tabs',p.document->'$.tabs',
  'capabilities',p.document->'$.capabilities') AS document,
  (SELECT count(*) FROM json_each(p.document,'$.tasks') WHERE value->>'$.retired' IS NULL) AS total,
  (SELECT count(*) FROM json_each(p.document,'$.tasks') WHERE value->>'$.retired' IS NULL AND value->>'$.status'='Done') AS done`;

function projection(row,rudi){
  if(!row||!validPortfolioSlug(row))return;
  const view=projectView(row);
  if(!view)return;
  const progress=row.total===undefined?
    {total:view.tasks.length,done:view.tasks.filter(t=>t.status==="Done").length}:row;
  const status=initiativeStatus(view.schedule?progress:null,row.lifecycle,view.summary.type);
  const fields={status,writable:!!row.writable,revision:row.revision};
  const owner=row.role==="owner";
  if(rudi){
    fields.canChangeStatus=owner&&view.schedule;
    fields.canAssignBusinessUnit=owner&&!!row.unitsEnabled;
    if(!row.writable)fields.contentRestriction=!owner?"owner_required":row.client==="rudi"?"original":"client_filed";
  }
  if((rudi?owner:row.writable)&&row.unitsEnabled){
    fields.businessUnitId=row.unitId;
    fields.businessUnitName=row.unitName;
    fields.businessUnitAssignmentRevision=row.assignment??0;
  }
  if(view.schedule)fields.openTasks=progress.total-progress.done;
  else delete view.summary.endDate;
  if(view.summary.type==="role")view.summary.type="operation";
  Object.assign(view.summary,fields);
  return view;
}

export async function readPortfolio(db,email,name,args,rudi){
  if(name==="projects_list"){
    const {limit=10,offset=0,status="Current"}=args;
    const {results}=await db.prepare(columns+summary+from+" ORDER BY p.edited_at DESC,p.slug LIMIT ? OFFSET ?")
      .bind(email,1,limit+1,offset).all();
    // Page through the authorized query even when tab or status filters hide a page.
    const items=results.slice(0,limit).map(row=>projection(row,rudi)).filter(Boolean).map(v=>v.summary)
      .filter(p=>status==="All"||(status==="Current"?p.status!=="Archived":p.status===status));
    return {items,nextOffset:results.length>limit?offset+limit:null};
  }
  const row=await db.prepare(columns+"p.document"+from+" AND i.plan_uuid=?").bind(email,1,args.id).first();
  const view=projection(row,rudi);
  const privateOwner=rudi&&row?.writable===1&&view?.summary.role==="owner";
  if(nativeContent(name,args)&&!privateOwner)return {error:"Initiative or view unavailable."};
  let data=name==="teams_inbox"?inbox(view,args):readProject(view,name,args);
  if(privateOwner)data=ownerContent(row,view,name,args,data);
  if(!data||data.error)return {error:"Initiative or view unavailable."};
  if(name==="projects_read"&&row.role==="owner"){
    const plan=JSON.parse(row.document);
    data.capabilities=capabilitiesFor(plan);
    data.domain=plan.domain??"";
    if(rudi&&row.writable&&view.schedule)data.sections=sectionNames(plan);
    if(row.writable){
      const links=await db.prepare("SELECT i.plan_uuid AS id,p.revision"+scope+
        " AND p.slug IN (SELECT operation FROM workspace_support WHERE project=? UNION SELECT project FROM workspace_support WHERE operation=?) ORDER BY i.plan_uuid")
        .bind(email,row.slug,row.slug).all();
      if(links.results.length)data[plan.type==="role"?"setupProjects":"supports"]=links.results;
      if(hasOutputs(plan,availableTabs(plan))&&plan.deliverables?.length)
        data.deliverables=plan.deliverables.map(({id,name,owner,due,status,criteria})=>({id,name,owner,due,status,criteria}));
    }
  }
  const detailed=name==="projects_report"&&args.detail;
  const inboxView=name==="teams_inbox"&&rudi;
  if(detailed&&(!rudi||!row.writable||!view.schedule||!view.team))return {error:"Owner detail unavailable."};
  if((name==="projects_tasks"||detailed||inboxView)&&view.schedule&&row.writable===1){
    const refs=await hostedPrerequisites(db,email,row);
    if(name==="projects_tasks")ownerTasks(row,data,args,refs);
    else{
      const plan=JSON.parse(row.document);
      if(!hasOutputs(plan,availableTabs(plan)))delete plan.deliverables;
      const report=taskReport(plan,new Date(),refs.read);
      if(detailed){
        Object.assign(data,report,{id:row.id,type:view.summary.type});
        for(const task of data.tasks)if(task.prerequisites)task.prerequisites=task.prerequisites.map(refs.publicRef);
      }else{
        const byId=new Map(report.tasks.map(t=>[t.id,t]));
        for(const task of data.items){
          const {ready,waitingFor,prerequisites}=byId.get(task.id);
          Object.assign(task,{ready,waitingFor,prerequisites:prerequisites?.map(refs.publicRef)});
        }
      }
    }
  }
  if(name==="projects_report")data.status=view.summary.status;
  if(privateOwner&&["projects_read","projects_report","projects_tasks","teams_inbox"].includes(name)){
    const context=await currentVersion(db,email,row);
    if(context===null)return {error:"Plan changed or unavailable. Read again before continuing."};
    if(context)data.versionContext=context;
  }
  return {...data,revision:row.revision};
}
