import {page} from "./shell.mjs";
import {reviewTabs} from "./visibility.mjs";
import {bounds,decodePlan,validateBranding,documentLink} from "./plan.mjs";
import {reviewedNext} from "./prerequisites.mjs";

function label(value, max=120) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) {
    throw Error("Review the viewer labels.");
  }
  return value.trim();
}
function date(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value) {
    throw Error("Expected a valid date in YYYY-MM-DD format.");
  }
  return value;
}

function reviewedWorkspace(plan,{branding,team=[],documents=[],strategy,target,sections=[],reviews={}},tabs,meetings){
  if(![team,documents,sections].every(Array.isArray))throw Error("Review the team and documents.");
  const seen=new Set();
  const members=team.map(({name,role,teamGroup})=>{
    const member=plan.team.find(m=>m.type==="human"&&m.name===name);
    if(!member||member.role!==role||
       seen.has(name)||!role||name.includes("@")||role.includes("@"))
      throw Error("Review each team name and responsibility against the current plan.");
    seen.add(name);
    // Sharing a name and role does not also approve the private group label.
    if(teamGroup===undefined)return {name,role};
    if(label(teamGroup,80)!==teamGroup||teamGroup.includes("@")||member.teamGroup!==teamGroup)throw Error("Review the team group.");
    return {name,role,teamGroup};
  });
  return {
    team:tabs.team==="view"?members:[],
    documents:tabs.library==="view"?documents.map(({title,url})=>({title:label(title),url:documentLink(url)})):[],
    ...(tabs.overview==="view"?{reviews:Object.fromEntries(meetings.filter(day=>Object.hasOwn(reviews,day))
      .map(day=>[day,label(reviews[day],180)]))}:{}),
    ...(tabs.overview==="view"&&strategy?{strategy:label(strategy,600)}:{}),
    ...(tabs.overview==="view"&&target?{target:label(target,600)}:{}),
    ...(tabs.overview==="view"&&sections.length?{sections:sections.map(s=>({
      title:label(s.title),body:label(s.body,4000)
    }))}:{}),
    ...(branding?{branding:validateBranding(branding===true?plan.branding:branding)}:{})
  };
}

// Only reviewed display labels and schedule metadata may reach a stakeholder.
export function projectView(snapshot,profile) {
  const {plan}=decodePlan(snapshot);
  if (plan.type!=="project" || !Array.isArray(profile?.activities) || !profile.activities.length)
    throw Error("Choose a project and a reviewed list of activities.");
  const [first,last]=bounds(plan);
  const byId=new Map(plan.tasks.filter(t=>!t.retired).map(t=>[t.id,t]));
  const selected=new Set(profile.activities.map(t=>t.id));
  if (selected.size!==profile.activities.length) throw Error("Duplicate viewer entry.");
  const groups=[],rows=[],meetings=[];
  for (const item of profile.activities) {
    const t=byId.get(item.id);
    if (!t || item.kind!==t.kind) throw Error("Review the selected activities and types.");
    if (t.kind==="meeting") {
      meetings.push(t.start);
      continue;
    }
    const group=label(item.group,60);
    if (!groups.includes(group)) groups.push(group);
    let start=t.start;
    if (item.earlier) {
      const earlier=date(item.earlier.start);
      if (t.kind!=="estimate" || earlier>=first) throw Error("Invalid prior estimate.");
      if (start===first && t.end===date(item.earlier.through)) start=earlier;
    }
    rows.push({id:t.id, group:groups.indexOf(group), title:label(item.title), team:label(item.team,80),
      start,end:t.end,needs:t.needs.filter(id=>selected.has(id) && byId.get(id).kind!=="meeting"),
      kind:t.kind,status:t.status});
  }
  if (!rows.length) throw Error("Select at least one activity.");
  const tabs=reviewTabs(profile.workspace);
  const schedule=tabs.gantt==="view"||tabs.tasks==="view";
  const brief=!profile.workspace||tabs.overview==="view";
  return {tabs,client:label(profile.client),title:label(profile.title),period:label(profile.period,40),
    updated:date(profile.updated),first,last,objective:brief?label(profile.objective??"Project schedule",600):"",
    caveat:schedule&&profile.caveat ? label(profile.caveat,300) : "",
    groups:schedule?groups:[],rows:schedule?rows:[],meetings:brief?meetings.sort():[],
    ...(schedule&&brief?reviewedNext(rows,plan):{}),
    ...(profile.workspace?{workspace:reviewedWorkspace(plan,profile.workspace,tabs,meetings)}:{})};
}

function theme({accent="#254fd4",colors=[]}) {
  if (!Array.isArray(colors) || colors.length>4 ||
      ![accent,...colors].every(value=>typeof value==="string" && /^#[0-9a-f]{6}$/i.test(value)))
    throw Error("Use six-digit hexadecimal colors and up to four phase colors.");
  return [":root{--blue:"+accent+"}",
    ...colors.map((value,i)=>':root{--phase-'+i+':'+value+';--phase-tint-'+i+':color-mix(in srgb,'+value+' 14%,var(--paper))}')].join("\n");
}

export function viewer({snapshot,profile}) {
  const view=projectView(snapshot,profile);
  return page({reviewed:view,theme:theme(profile)});
}
