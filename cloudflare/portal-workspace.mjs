import {presentation} from "./initiative-policy.mjs";
import {directoryProfiles} from "./portal-directory.mjs";
import {connectProfiles,viewerProfiles} from "./portal-profiles.mjs";
import {ownerGrants,sharedInitiatives} from "./portal-grants.mjs";
import {selected,available} from "./portal-permissions.mjs";
import {groupSignins} from "./workspace-profile.mjs";
import {contrast} from "../src/display.mjs";
import {bounds} from "../src/plan.mjs";
import {reviewedData} from "./portal-view.mjs";
import {workspaceLinks} from "./portal-schedules.mjs";
import {dashboardColumns,overviewFields} from "./workspace-summary.mjs";

function summary(row,team,tabs,finish){
  const {slug,name,type,role,edited_at,path}=row;
  const scheduled=tabs.some(key=>["gantt","tasks","board","calendar"].includes(key));
  const fields=overviewFields(row,team,tabs,scheduled);
  if(fields.scheduleTab==="tasks"&&!tabs.includes("tasks"))fields.scheduleTab=tabs.includes("board")?"board":"calendar";
  if(role!=="owner")delete fields.linkVersion;
  const {tasks}=fields;
  const progress=scheduled?{finish,edited_at,total:tasks.length,done:tasks.filter(t=>t.status==="Done").length,
    blocked:tasks.filter(t=>t.status==="Blocked").length}:{};
  return {slug,name,type,role,path,team,...fields,...progress};
}
function workspace(config,plans){
  const {name,logo,accent:color,header}=config.review.workspace.branding??{};
  const readable=value=>/^#[a-f0-9]{6}$/i.test(value)&&contrast(value,"#fbf8f1")>=4.5;
  const accent=[color,header].find(readable);
  const logoInk=logo&&readable(header)?header:undefined;
  return {branding:{name,logo,accent,logoInk},creator:false,plans,portfolio:plans.length>1&&plans.every(p=>p.role==="owner")?workspaceLinks.portfolio:false};
}

// Only the owner audience reaches this query. Bind the tenant and active membership
// on every row. Enrolled organizations can outlive the first reviewed project.
export async function ownerDashboard(db,email,config){
  const {results}=await db.prepare(`SELECT p.slug,p.edited_at,m.role,${dashboardColumns}
    (SELECT json_group_array(json_object('member',l.member,'tabs',v.tabs,'email',v.email))
      FROM project_signin_links l JOIN viewer_access v ON v.project=l.project AND v.email=l.email
      ${config.organization?"JOIN portal_memberships a ON a.client=p.client AND a.id=v.id AND a.email=v.email AND a.enabled=1":""}
      WHERE l.project=p.slug AND p.slug=?) AS viewerLinks,
    json_extract(p.document,'$.name') AS name,json_extract(p.document,'$.type') AS type,
    json_extract(p.document,'$.month') AS month,json_extract(p.document,'$.endDate') AS endDate,
    (SELECT json_group_array(json_object('name',t.value->>'$.name','type',t.value->>'$.type',
      'role',t.value->>'$.role','teamGroup',t.value->>'$.teamGroup','supervisor',t.value->>'$.supervisor'))
      FROM json_each(p.document,'$.team') t) AS team
    FROM projects p JOIN members m ON p.slug=m.project JOIN plan_ids i ON i.project=p.slug
    LEFT JOIN project_signin_links s ON s.project=p.slug AND s.email=m.email
    WHERE p.client=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'
    ORDER BY p.edited_at DESC,i.plan_id`).bind(config.slug,config.client,email).all();
  const rows=results.filter(row=>/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(row.slug));
  if(!rows.length||!config.organization&&!rows.some(row=>row.slug===config.slug))return;
  const keys=new Map();
  const grants=config.organization||rows.length>1?await ownerGrants(db,config,email):[];
  const data=workspace(config,rows.map(row=>{
    const type=row.type??"project";
    const finish=type==="role"?null:bounds({month:row.month,endDate:row.endDate??undefined})[1];
    const team=JSON.parse(row.team);
    const extra=grants.filter(g=>g.project===row.slug);
    const primary=JSON.parse(row.viewerLinks);
    const verified=JSON.parse(row.verifiedLinks);
    if(row.slug===config.slug){
      for(const link of primary)if(grants.some(g=>g.email===link.email))verified.push(link);
    }
    groupSignins(team,{verifiedLinks:JSON.stringify([...verified,...extra])},keys);
    const viewers=new Map(primary.map(link=>[link.member,link]));
    const allowed=available(config.review);
    for(const person of team){
      if(person.type!=="human")continue;
      if(person.name===row.linkedMember)person.access="owner";
      else if(extra.some(g=>g.member===person.name)){
        person.access=extra.find(g=>g.member===person.name).role;
        person.visibleTabs=extra.find(g=>g.member===person.name).tabs;
      }else if(viewers.has(person.name)){
        const row=viewers.get(person.name);
        person.access=presentation(selected(row,allowed),row.tabs).role;
        person.visibleTabs=selected(row,allowed);
      }else person.access="unlinked";
    }
    return summary({...row,type,path:"/projects/"+row.slug},team,["team","gantt","tasks"],finish);
  }));
  if(!await directoryProfiles(db,config.client,data.plans,true))
    connectProfiles(data.plans,(_slug,p)=>p.identity??(p.access==="unlinked"?null:p));
  return {...data,manageSlug:config.slug,organization:config.organization||undefined};
}

// Load titles only after the owner opens Library. Keep all private files and
// file URLs out of both the dashboard payload and viewer endpoints.
export async function ownerLibrary(db,email,config){
  const {results}=await db.prepare(`SELECT p.slug,
    (SELECT json_group_array(t.value->>'$.title') FROM json_each(p.document,'$.library.items') t) AS titles
    FROM projects p JOIN members m ON p.slug=m.project JOIN plan_ids i ON i.project=p.slug
    WHERE p.client=? AND p.active=1 AND m.email=? AND m.enabled=1 AND m.role='owner'`)
    .bind(config.client,email).all();
  if(results.length<2||!config.organization&&!results.some(row=>row.slug===config.slug))return;
  return results.map(row=>({slug:row.slug,titles:JSON.parse(row.titles)}));
}

// A reviewer never queries owner summaries. Derive even dates and totals from
// the same tab-filtered snapshot as their project. Never forward raw documents.
async function viewerSummary(db,email,config,record,grant,guest,path,combined,preview){
  const {tabs,role,first}=grant;
  const {slug}=config;
  const data=reviewedData(config,record,false,tabs,undefined,guest);
  const team=(data.workspace.team??[]).map(({name,role,teamGroup})=>({name,role,teamGroup,type:"human"}));
  const linkedMember=record.member??(team.length?await db.prepare("SELECT member FROM project_signin_links WHERE project=? AND email=?")
    .bind(slug,email).first("member"):null);
  const chart=combined&&tabs.includes("gantt");
  const tasks=data.rows.map(({id,title,start,end,kind,status})=>({id,name:title,end,kind,status,...(chart?{start}:{})}));
  const row={slug,path,name:data.title,type:"project",role,
    scheduled:JSON.stringify(tasks),linkedMember,edited_at:data.updated};
  const result=summary(row,team,tabs,data.last);
  if(first)result.first=first;
  if(preview&&role==="manager")result.preview=true;
  if(combined&&tabs.includes("library")){
    result.library=data.workspace.documents.map(({title,url})=>({
      title,url:preview&&!config.scopedFiles?config.origin+"/projects"+new URL(url).pathname:url
    }));
  }
  return result;
}

export async function viewerDashboard(env,email,config,record,grant,guest,preview){
  const {tabs}=grant;
  const plans=[];
  const extra=await sharedInitiatives(env,config,email,guest,null,preview);
  const combined=extra.length+Number(tabs.length>0)>1;
  const prefix=preview?"/projects/workspace/viewers/"+preview:null;
  if(tabs.length){
    const path=prefix?config.editorPath+"/preview/"+preview:(guest?"/shared":"")+"/"+config.slug+"/";
    plans.push(await viewerSummary(env.DB,email,config,record,grant,guest,path,combined,preview));
  }
  for(const item of extra){
    const path=prefix?prefix+"/"+item.profile.slug:(guest?"/shared":"/workspace")+"/initiatives/"+item.profile.slug+"/";
    plans.push(await viewerSummary(env.DB,email,item.profile,item.record,item.grant,guest,path,combined,preview));
  }
  if(!await directoryProfiles(env.DB,config.client,plans))await viewerProfiles(env.DB,plans,config.slug);
  if(plans.length)return workspace(config,plans);
}
