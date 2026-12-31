import {portfolioSchedules} from "../src/portfolio-data.mjs";

// The mapping belongs to the source project, outside editable plan documents.
// Fetch it only for the schedules the current owner may see in this tenant.
const columns=`,json_extract(p.document,'$.tasks') AS tasks,json_extract(p.document,'$.sections') AS sections,
  s.workspace,s.source_id AS project`;
const sources=" LEFT JOIN portfolio_sources s ON s.slug=p.slug ";
function schedules(records){
  return portfolioSchedules(records.map(record=>({...record,
    tasks:JSON.parse(record.tasks),sections:JSON.parse(record.sections??"null")})));
}

export const workspaceLinks={home:"/projects/workspace/home",label:"Workspace",portfolio:"/projects/portfolio/gantt"};

export async function ownerProjects(db,email,client,schedule=false){
  const {results}=await db.prepare(`SELECT p.slug,json_extract(p.document,'$.name') AS name${schedule?columns:""}
    FROM projects p JOIN members m ON m.project=p.slug JOIN plan_ids i ON i.project=p.slug
    ${schedule?sources:""}
    WHERE p.client=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'
    ORDER BY i.plan_id`).bind(client,email).all();
  return results.filter(row=>/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(row.slug));
}

export async function portfolioPage(db,email,config,template){
  const records=await ownerProjects(db,email,config.client,true);
  if(records.length<2||!config.organization&&!records.some(record=>record.slug===config.slug))return;
  const {branding}=config.review.workspace;
  const data=JSON.stringify({branding,projects:schedules(records),links:workspaceLinks}).replaceAll("<","\\u003c");
  return template?template.replace("~PORTFOLIO_DATA~",()=>data):data;
}

// Only the LearnRUDI workspace owner can combine original and online plans.
// Keep other organizations and external workspace registrations out of this query.
export async function workspaceProjects(db,email,schedule=false,aliasHome=null){
  const {results}=await db.prepare("SELECT p.slug,p.client,json_extract(p.document,'$.name') AS name"+(schedule?columns:"")+
    " FROM projects p JOIN members m ON m.project=p.slug"+(schedule?sources:"")+
    " WHERE p.client IN ('rudi','rudi-online') AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'"+
    " ORDER BY p.client,p.slug").bind(email).all();
  const projects=[];
  for(const record of results){
    const {slug,client,name}=record;
    const original=client==="rudi";
    if(!(original?/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/:/^w-[a-f0-9]{64}$/).test(slug))continue;
    const prefix=aliasHome&&original?"https://rudi-projects.learnrudi.com":"";
    const path=prefix+(original?"/projects/":"/workspace/plans/")+slug;
    projects.push({...(schedule?record:{slug,name}),path});
  }
  const links={home:aliasHome??"/workspace",label:"Workspace",portfolio:"/workspace/portfolio"};
  return {projects:schedule?schedules(projects):projects,links};
}
