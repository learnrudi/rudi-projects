import {capabilitiesFor} from "../../src/plan.mjs";
import {portfolioScope,validPortfolioSlug,lifecycleColumn,initiativeStatus} from "../initiative-status.mjs";
import {projectView,readProject} from "./reads.mjs";
import {ownerTasks} from "./owner-tasks.mjs";
import {inbox} from "./owner-team.mjs";

// The owner endpoint authenticates the RUDI workspace owner. Per-plan access
// can still be limited to a viewer or contributor with only selected tabs.
const from=` FROM projects p JOIN plan_ids i ON i.project=p.slug
  JOIN members m ON m.project=p.slug
  LEFT JOIN project_tab_access a ON a.project=p.slug AND a.email=m.email
  LEFT JOIN original_tab_layouts l ON l.project=p.slug
  LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email
  WHERE ${portfolioScope}`;
const columns=`SELECT i.plan_uuid AS id,p.slug,p.client,p.revision,m.role,a.tabs,l.layout AS originalLayout,
  s.member AS linkedMember,${lifecycleColumn},
  (m.role='owner' AND p.client='rudi-online' AND NOT EXISTS
    (SELECT 1 FROM workspace_client_plans c WHERE c.project=p.slug AND c.client_id IS NOT NULL)) AS writable,`;
const summary=`json_object('name',p.document->>'$.name','type',p.document->>'$.type',
  'month',p.document->>'$.month','tabs',p.document->'$.tabs',
  'capabilities',p.document->'$.capabilities') AS document,
  (SELECT count(*) FROM json_each(p.document,'$.tasks')) AS total,
  (SELECT count(*) FROM json_each(p.document,'$.tasks') WHERE value->>'$.status'='Done') AS done`;

function projection(row){
  if(!row||!validPortfolioSlug(row))return;
  const view=projectView(row);
  if(!view)return;
  const progress=row.total===undefined?
    {total:view.tasks.length,done:view.tasks.filter(t=>t.status==="Done").length}:row;
  const status=initiativeStatus(view.schedule?progress:null,row.lifecycle,view.summary.type);
  const fields={status,writable:!!row.writable,revision:row.revision};
  if(view.schedule)fields.openTasks=progress.total-progress.done;
  else delete view.summary.endDate;
  if(view.summary.type==="role")view.summary.type="operation";
  Object.assign(view.summary,fields);
  return view;
}

export async function readPortfolio(db,email,name,args){
  if(name==="projects_list"){
    const {limit=10,offset=0,status="Current"}=args;
    const {results}=await db.prepare(columns+summary+from+" ORDER BY p.edited_at DESC,p.slug LIMIT ? OFFSET ?")
      .bind(email,1,limit+1,offset).all();
    // Page through the authorized query even when tab or status filters hide a page.
    const items=results.slice(0,limit).map(projection).filter(Boolean).map(v=>v.summary)
      .filter(p=>status==="All"||(status==="Current"?p.status!=="Archived":p.status===status));
    return {items,nextOffset:results.length>limit?offset+limit:null};
  }
  const row=await db.prepare(columns+"p.document"+from+" AND i.plan_uuid=?").bind(email,1,args.id).first();
  const view=projection(row);
  const data=name==="teams_inbox"?inbox(view,args):readProject(view,name,args);
  if(!data)return {error:"Initiative or view unavailable."};
  if(name==="projects_read"&&row.role==="owner"){
    const plan=JSON.parse(row.document);
    data.capabilities=capabilitiesFor(plan);
    data.domain=plan.domain??"";
  }
  if(name==="projects_tasks"&&view.schedule&&row.writable===1)ownerTasks(row,data,args);
  if(name==="projects_report")data.status=view.summary.status;
  return {...data,revision:row.revision};
}
