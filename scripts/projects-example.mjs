import {readFileSync} from "node:fs";
import {createPlan,validatePlan} from "../src/plan.mjs";

const repo="https://github.com/learnrudi/rudi-projects";
const owner="Brandon Z. Hoff";
const agents=[
  ["Codex","Engineering","Maintain the editor and shared project model."],
  ["Design agent","Design","Check navigation, responsive layouts and readability."],
  ["QA agent","Testing","Test schedule changes and access with sample data."],
  ["Cloud agent","Infrastructure","Prepare hosting plans and permission checks."]
];

// Snapshot of public merges through #17. Dates are merge days in America/New_York.
// Assignments show ongoing responsibility for the feature, not Git authorship.
const merged=[
  [1,18,"Editable plans and reviewed exports","Codex"],
  [2,18,"Stable header and tabs","Design agent"],
  [3,18,"Compact schedule rows","Design agent"],
  [4,18,"Simpler schedule layout","Design agent"],
  [5,19,"Scoped project discovery and MCP","Codex"],
  [6,19,"Custom tabs and lists","Codex"],
  [7,20,"Section colors and quick add","Design agent"],
  [8,20,"Sections, subtasks and scrolling","Codex"],
  [9,20,"Project links and parent completion","Codex"],
  [10,20,"Branding and document library","Design agent"],
  [11,20,"Shared editor and viewer layout","Codex"],
  [12,20,"Gantt resize boundary fix","QA agent"],
  [13,20,"Compact tasks and section filters","Design agent"],
  [14,20,"Task details sidebar","Design agent"],
  [15,21,"Connected tasks and team permissions","Codex"],
  [16,21,"Internal Cloud editor package","Cloud agent"],
  [17,21,"Multi-year Gantt and date dragging","Codex"]
];

function projectTeam(keys){
  const tabs=Object.fromEntries(keys.map(key=>[key,"edit"]));
  return [
    {type:"human",name:owner,role:"Project lead",access:{role:"owner",tabs}},
    ...agents.map(([name,role,skills])=>({name,role,skills,type:"agent",supervisor:owner,
      context:"Planning assignment only. Historical work is linked to its pull request.",
      permissions:"Prepare changes for review. No sign-in, deployment or access grants."}))
  ];
}

function addWork(plan){
  const roles=new Map(plan.team.map(m=>[m.name,m.role]));
  function task(id,section,name,assignee,start,end,status,extra={}){
    plan.tasks.push({id,name,group:plan.sections[section],lead:roles.get(assignee),assignee,
      start,end,status,kind:"work",needs:[],notes:"",...extra});
  }
  for(const [number,day,title,agent] of merged){
    const date="2026-12-"+day;
    const section=number<=6?0:number<=14?1:2;
    task("pr-"+number,section,title,agent,date,date,"Done",{
      notes:"Merged in #"+number+" on "+date+". See Library → Pull request. "+repo+"/pull/"+number});
  }

  task("editor",3,"Review the shared editor",owner,"2026-12-21","2026-12-23","In progress",{
    notes:"The branch is ready for review. Adoption in RUDI Cloud requires a separate package update."});
  const checked={parentId:"editor",notes:"Verified locally on the feature branch. Pending review."};
  task("roles",3,"Separate role, assignee and status","Codex","2026-12-21","2026-12-21","Done",checked);
  task("mobile",3,"Fit the brief and tabs on phones","Design agent","2026-12-21","2026-12-21","Done",checked);
  task("checks",3,"Check the shared Cloud package","QA agent","2026-12-21","2026-12-21","Done",checked);
  task("devices",3,"Test Safari on a phone","QA agent","2026-12-22","2026-12-23","Planned",{parentId:"editor"});
  task("pin",3,"Adopt the reviewed package in Cloud","Cloud agent","2026-12-28","2026-12-30","Planned",{needs:["editor"]});

  task("pilot",4,"Confirm pilot scope and domain",owner,"2027-01-04","2027-01-04","Blocked",{
    kind:"decision",notes:"Select a test zone, approved identities and data boundary before provisioning. Use synthetic data."});
  task("setup",4,"Automate client setup","Cloud agent","2027-01-05","2027-01-15","Planned",{needs:["pilot"]});
  task("data",4,"Bind D1 and private R2","Cloud agent","2027-01-05","2027-01-08","Planned",{parentId:"setup",needs:["pilot"]});
  task("access",4,"Require Access and project grants","Codex","2027-01-11","2027-01-15","Planned",{parentId:"setup",needs:["data"]});
  task("isolation",4,"Test isolation and revocation","QA agent","2027-01-18","2027-01-22","Planned",{
    needs:["setup"],notes:"Test a second project and a second client. Confirm denial for a viewer write, a revoked member and a cross-project file."});
  task("release",4,"Review the pilot",owner,"2027-01-25","2027-01-25","Planned",{kind:"decision",needs:["isolation"]});
}

function library(plan,decisions){
  const guide=readFileSync(new URL("../CLOUDFLARE.md",import.meta.url));
  const file=(id,title,body,location={})=>({id,title,filename:title+".md",
    data:Buffer.from(body).toString("base64"),...location});
  const docs=[
    ["README.md","Projects user guide"],["SHARING.md","Shared editing and MCP"],
    ["MANAGED-TASKS.md","Connected editor and permissions"],["SKILL.md","Projects operator guide"]
  ];
  const references=[
    ["d1","D1 database","d1/"],["r2","R2 object storage","r2/"],
    ["access","Access policies","cloudflare-one/access-controls/policies/"],
    ["bindings","Worker bindings","workers/runtime-apis/bindings/"]
  ];
  const taskLinks=merged.map(([number])=>({taskId:"pr-"+number,documentId:"merge-"+number}));
  return {folders:["Decisions","Guides","GitHub"],taskLinks,items:[
    file("brief","Project brief",["# "+plan.name,plan.objective,plan.strategy,plan.target].join("\n\n")),
    file("choices","Design decisions",decisions.map(d=>"- ["+(d.done?"x":" ")+"] "+d.name+". "+d.notes).join("\n"),{folder:"Decisions"}),
    file("launch","Cloudflare activation plan",guide,{section:"Cloudflare pilot",type:"Proposal"}),
    ...docs.map(([path,title],i)=>({id:"guide-"+i,title,type:"Guide",folder:"Guides",url:repo+"/blob/main/"+path})),
    ...references.map(([id,title,path])=>({id,title,type:"Reference",section:"Cloudflare pilot",url:"https://developers.cloudflare.com/"+path})),
    ...merged.map(([number,,title])=>({id:"merge-"+number,title:"#"+number+" · "+title,
      type:"Pull request",folder:"GitHub",url:repo+"/pull/"+number}))
  ]};
}

export function projectsExample(){
  const plan=createPlan("Building RUDI Projects","2026-12");
  plan.objective="Build a lightweight project editor for standalone use, RUDI Cloud and private client workspaces.";
  plan.strategy="The first 17 pull requests landed December 18–21, 2026. Each has a task and a Library link. Agent assignments show who maintains each area. The shared editor is in review and the Cloudflare pilot dates are proposed.";
  plan.target="An owner can open a branded project URL, assign work and share a file. Each member sees only the projects and tabs they can access.";
  const decisions=[
    {name:"Share one editor across hosts",notes:"RUDI Cloud supplies signed-in identities and enforces permissions.",done:true},
    {name:"Separate role and assignee",notes:"A handoff leaves the job and its status intact.",done:true},
    {name:"Approve the Cloudflare pilot",notes:"Review the proposal in Library. Confirm the client boundary, domain and identities.",done:false}
  ];
  plan.tabs=[{id:"library",visible:true},{id:"custom-decisions",name:"Decisions",visible:true,items:decisions},
    {id:"deliverables",visible:true},{id:"analytics",visible:true}];
  plan.team=projectTeam(["overview","team","gantt","tasks",...plan.tabs.map(tab=>tab.id)]);
  plan.sections=["Editor foundations","Schedule and library","RUDI Cloud","Shared editor review","Cloudflare pilot"];
  plan.links=[
    {id:"repo",title:"RUDI Projects on GitHub",url:repo},
    {id:"merged",title:"Merged pull requests",url:repo+"/pulls?q=is%3Apr+is%3Amerged"}
  ];
  addWork(plan);
  plan.deliverables=[
    {id:"core",name:"Editor and reviewed exports",owner:"Codex",due:"2026-12-20",status:"Accepted",criteria:"Merged changes #1–14 are on main."},
    {id:"cloud",name:"Connected editor package",owner:"Cloud agent",due:"2026-12-21",status:"Accepted",criteria:"Merged changes #15–17 are on main."},
    {id:"editor",name:"Responsive shared editor",owner:"Design agent",due:"2026-12-23",status:"In review",criteria:"Review the brief, assignment controls and schedule on desktop and mobile."},
    {id:"pilot",name:"Cloudflare pilot decision",owner,due:"2027-01-25",status:"Planned",criteria:"Review access, file isolation, recovery and the proposed hosting cost."}
  ];
  plan.library=library(plan,decisions);
  return validatePlan(plan);
}
