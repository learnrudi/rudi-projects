// Both navigation and the timeline use the same tenant and membership checks.
// Editors receive only names. The owner portfolio never hydrates file bodies.
export async function ownerProjects(db,email,client,schedule=false){
  const extra=schedule?",json_extract(p.document,'$.tasks') AS tasks,json_extract(p.document,'$.sections') AS sections":"";
  const {results}=await db.prepare(`SELECT p.slug,json_extract(p.document,'$.name') AS name${extra}
    FROM projects p JOIN members m ON m.project=p.slug JOIN plan_ids i ON i.project=p.slug
    WHERE p.client=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'
    ORDER BY i.plan_id`).bind(client,email).all();
  return results.filter(row=>/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(row.slug));
}

function scheduleOnly({slug,name,tasks,sections}){
  const rows=JSON.parse(tasks).map(({name,group,start,end,kind,status})=>({name,group,start,end,kind,status}));
  const groups=JSON.parse(sections??"null")??[];
  return {slug,name,groups:[...new Set([...groups,...rows.map(row=>row.group)])],rows};
}

export async function portfolioPage(db,email,config,template){
  const records=await ownerProjects(db,email,config.client,true);
  if(records.length<2||!records.some(record=>record.slug===config.slug))return;
  const {branding}=config.review.workspace;
  const data=JSON.stringify({branding,projects:records.map(scheduleOnly)}).replaceAll("<","\\u003c");
  return template.replace("~PORTFOLIO_DATA~",()=>data);
}

// Only the LearnRUDI workspace owner can combine original and online plans.
// Keep other organizations and external workspace registrations out of this query.
export async function workspaceProjects(db,email,schedule=false){
  const extra=schedule?",json_extract(p.document,'$.tasks') AS tasks,json_extract(p.document,'$.sections') AS sections":"";
  const {results}=await db.prepare("SELECT p.slug,p.client,json_extract(p.document,'$.name') AS name"+extra+
    " FROM projects p JOIN members m ON m.project=p.slug"+
    " WHERE p.client IN ('rudi','rudi-online') AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'"+
    " ORDER BY p.client,p.slug").bind(email).all();
  const projects=[];
  for(const record of results){
    const {slug,client,name}=record;
    const original=client==="rudi";
    if(!(original?/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/:/^w-[a-f0-9]{64}$/).test(slug))continue;
    const path=(original?"/projects/":"/workspace/plans/")+slug;
    projects.push({...(schedule?scheduleOnly(record):{slug,name}),path});
  }
  const links={home:"/workspace",label:"Workspace",portfolio:"/workspace/portfolio"};
  return {projects,links};
}
