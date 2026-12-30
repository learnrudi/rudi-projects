import {assignable,packGrant,presentation,validPolicy} from "./initiative-policy.mjs";
import {changeSignin} from "./signin-links.mjs";
import {builtInTabs,enabled} from "../src/plan.mjs";
import {hidePrerequisites} from "../src/prerequisites.mjs";

// Use the same tab order as navigation, including older plans without a Library entry.
function visibleIds(tabs){
  const keys=tabs.filter(tab=>tab.visible).map(tab=>tab.id);
  if(!tabs.some(tab=>tab.id==="library"||tab.name?.toLowerCase()==="library"))keys.push("library");
  return keys;
}

// Web layout selections alone do not authorize a connected reader.
export function availableTabs(plan){
  return ["overview","team","gantt","tasks",...visibleIds(plan.tabs??builtInTabs(plan))];
}
export function webTabs(plan){
  return [...availableTabs(plan),"board","calendar"];
}

// These lists describe the shared views before automatic updates. Never extend
// them for a new feature. Owners grant each additional view by its stable ID.
// A tool from outside the plan type's own list is an additional view.
const originalCore=["overview","team","gantt","tasks"];
const originalTools=type=>type==="campaign"?["prospects","sequences","pipeline"]:["deliverables"];

export function originalTabs(layout,type){
  if(!layout)return [...originalCore,...originalTools(type),"analytics","library","custom-decisions"];
  return [...originalCore,...visibleIds(JSON.parse(layout))];
}

export function effectiveTabs(allowed,stored,layout,type){
  const list=stored===null?originalTabs(layout,type):JSON.parse(stored);
  return allowed.filter(key=>list.includes(key));
}

// Contributor writes still require a writable schedule surface. Granting a
// read-only layout in isolation must never enable schedule or MCP writes.
export const hasSchedule=tabs=>tabs.includes("tasks")||tabs.includes("gantt");
export const hasWorkView=tabs=>hasSchedule(tabs)||tabs.includes("board")||tabs.includes("calendar");

// Remove hidden records before resolving any library objects or embedding a snapshot.
// The two schedule views and the two prospect views each share a record set.
const sharedFields=new Set(["name","month","endDate","type","capabilities","branding","tabs","objective","strategy","target",
  "links","tasks","sections","team","library","prospects","sequences","deliverables"]);
export function visibleDocument(document,tabs){
  const plan=JSON.parse(document);
  // Unknown fields belong to the owner until their own projection is defined.
  for(const key of Object.keys(plan))if(!sharedFields.has(key))delete plan[key];
  if(!tabs.includes("overview")){
    plan.objective=plan.strategy=plan.target="";
    delete plan.links;
  }
  if(!tabs.includes("library"))delete plan.library;
  plan.tasks=hidePrerequisites(plan.tasks);
  if(!hasWorkView(tabs)){
    plan.tasks=[];
    delete plan.sections;
    if(plan.library)delete plan.library.taskLinks;
    for(const item of plan.library?.items??[])delete item.section;
  }
  // Any plan type can hold either tool. A turned-off tool keeps its records and
  // layout entry for the owner, so a granted tab only counts while its tool is on.
  const shown=key=>tabs.includes(key)&&enabled(plan,key);
  if(plan.deliverables&&!shown("deliverables"))plan.deliverables=[];
  if(plan.sequences&&!shown("sequences"))plan.sequences=[];
  if(plan.prospects&&!shown("prospects")&&!shown("pipeline")){
    plan.prospects=[];
    for(const row of plan.sequences??[])row.prospectId="";
  }
  if(!tabs.includes("team")){
    plan.team=[];
    for(const row of [...plan.prospects??[],...plan.deliverables??[]])row.owner="";
  }else for(const person of plan.team)delete person.access;
  if(plan.tabs)plan.tabs=plan.tabs.filter(tab=>!tab.items||tabs.includes(tab.id));
  return JSON.stringify(plan);
}

// Odd IDs represent pending invitations, even IDs are enabled memberships.
// A pending choice never authorizes a request. Acceptance still requires the invited email.
function targets(client){
  const pending=client==="rudi-online"?`
    UNION ALL SELECT rowid*2+1,project,email,role,1 FROM workspace_invites
    WHERE state='pending' AND expires>unixepoch()*1000`:"";
  return `(SELECT rowid*2 AS id,project,email,role,0 AS pending FROM members
    WHERE enabled=1 AND role IN ('viewer','contributor')${pending})`;
}
function roster(client){
  return `SELECT m.id,m.email,m.role,m.pending,l.member,l.link_id AS linkId,a.tabs,b.layout,coalesce(a.revision,0) AS revision
    FROM ${targets(client)} m LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
    LEFT JOIN project_signin_links l ON l.project=m.project AND l.email=m.email
    LEFT JOIN original_tab_layouts b ON b.project=m.project
    WHERE m.project=?`;
}

export async function readPermissions(db,client,project,allowed){
  const {results}=await db.prepare(roster(client)+" ORDER BY m.email").bind(project.slug).all();
  const {type}=JSON.parse(project.document);
  const viewers=results.map(({layout,...row})=>{
    const tabs=effectiveTabs(allowed,row.tabs,layout,type);
    return {...row,...presentation(tabs,row.tabs,row.role)};
  });
  return {viewers,allowed,projectRevision:project.revision};
}

export async function previewTabs(db,client,project,id,allowed,bits){
  const row=await db.prepare(roster(client)+" AND m.id=?").bind(project.slug,id).first();
  if(!row)return;
  if(!bits)return presentation(effectiveTabs(allowed,row.tabs,row.layout,JSON.parse(project.document).type),row.tabs,row.role);
  const keys=bits.length===allowed.length?allowed:allowed.filter(key=>!["board","calendar"].includes(key));
  if(bits.length===keys.length)return {tabs:keys.filter((key,index)=>bits[index]==="1"),role:"viewer"};
}

export async function setPermissions(db,client,actor,project,allowed,input,activity=false){
  const manager=project.role==="manager";
  if(!input||typeof input!=="object")return {status:400};
  if(manager&&input.action)return {status:403};
  if(input.action)return changeSignin(db,actor,project,client,targets(client),input,{allowed,activity});
  const {tabs,member,id,revision,email,projectRevision,confirmHideAll,linkId=null}=input;
  if(!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(revision)||revision<0||
    typeof email!=="string"||(linkId!==null&&typeof linkId!=="string")||!Array.isArray(tabs)||!tabs.every(key=>allowed.includes(key))||
    new Set(tabs).size!==tabs.length||(!tabs.length&&confirmHideAll!==true)||
    Object.keys(input).some(key=>!["id","revision","projectRevision","email","tabs","member","linkId","confirmHideAll","policy"].includes(key)))
    return {status:400};
  if(input.policy!==undefined&&!validPolicy(input.policy,tabs))return {status:400};
  if(projectRevision!==project.revision)return {status:409};
  if(manager||input.policy){
    const roster=await readPermissions(db,client,project,webTabs(JSON.parse(project.document)));
    const target=roster.viewers.find(row=>row.id===id&&row.email===email);
    if(!target||target.pending&&input.policy?.role!==target.role)return {status:409};
    if(manager&&(!assignable(target,allowed,actor)||!input.policy||input.policy.role==="manager"))return {status:403};
  }
  if(member!==null&&!JSON.parse(project.document).team.some(m=>m.name===member&&m.type==="human"))return {status:400};
  // The writer, target, plan and last choice must still match in the write statement.
  const guard=manager?"o.role=? AND EXISTS (SELECT 1 FROM project_tab_access w WHERE w.project=p.slug AND w.email=o.email AND w.revision=? AND w.tabs=?)":"o.role='owner'";
  const writer=manager?[project.membership,project.grantRevision,project.tabs]:[];
  const saved=await db.prepare(`INSERT INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at)
    SELECT m.project,m.email,?,?,?,? FROM ${targets(client)} m JOIN projects p ON m.project=p.slug
    JOIN members o ON o.project=p.slug AND o.email=? AND o.enabled=1 AND ${guard}
    LEFT JOIN project_tab_access a ON a.project=m.project AND a.email=m.email
    LEFT JOIN project_signin_links l ON l.project=m.project AND l.email=m.email
    WHERE p.client=? AND p.slug=? AND p.active=1 AND p.revision=?
      AND m.id=? AND m.email=?
      AND coalesce(a.revision,0)=? AND l.member IS ? AND l.link_id IS ?
    ON CONFLICT(project,email) DO UPDATE SET tabs=excluded.tabs,
      revision=excluded.revision,changed_by=excluded.changed_by,changed_at=excluded.changed_at
    RETURNING revision`).bind(packGrant(input),revision+1,actor.sub,new Date().toISOString(),
      actor.email,...writer,client,project.slug,project.revision,id,email,revision,member,linkId).first();
  return saved?{status:200,data:saved}:{status:409};
}
