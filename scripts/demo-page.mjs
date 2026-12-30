import {readFileSync} from "node:fs";
import {exampleNav} from "./package.mjs";

const brand=JSON.parse(readFileSync(new URL("./product-brand.json",import.meta.url)));
const href="https://"+brand.subdomain+".learnrudi.com/";

export const demoLogin='<a class="demoLogin" href="'+href+'" target="_blank" rel="noopener noreferrer">Sign in</a>';

export function demoNav(){
  return exampleNav()
    .replace('id="backToExamples"','id="backToExamples" aria-label="All examples"')
    .replace(">Project<",">Projects<").replace(">Campaign<",">Campaigns<").replace(">Operation<",">Operations<")
    .replace("</nav>",demoLogin+"</nav>");
}

export function demoGallery(html){
  return html
    .replace(">Operation<",">Operations<")
    .replace(">Project<",">Projects<").replace(">Campaign<",">Campaigns<")
    .replace("Follow the team from the first task editor to a release decision.","Meet the team, check the timeline and open the documents behind a release.")
    .replace("Turn job postings into tailored invitations and track demo bookings.","Review outreach drafts, move prospects through the pipeline and track bookings.")
    .replace("See AI teammates sort daily mail and draft replies while people handle approvals.","Review weekly tasks, check draft replies and send refund decisions to a person.")
    .replace(/<a href="\?example=[^"]+" aria-label="Open [^"]+ example">[\s\S]*?<\/a>/g,
      card=>'<article>'+card+'<div class="demoShortcuts"></div></article>')
    .replace("<!-- EXAMPLE NAV -->",()=>'<section id="demoAttention" hidden><h3>Needs attention</h3><div id="demoQueue"></div></section>'+demoNav());
}

// Only adapt the empty, public editor template. Never rewrite plan JSON, saved
// drafts, job roles, storage keys or file types. Stop on a changed template.
export function demoEditor(html,branded=false,personal=false){
  const controls="function renderEditorControls(pristine,phases){";
  const labels=personal?[
    ['const gallery=get("exampleGallery");','const gallery=get("exampleGallery");\nconst personalEditor=gallery&&new URLSearchParams(location.search).has("personal");'],
    ['const core=[...coreViews,"calendar"].filter(', 'const core=[...coreViews,"calendar"].filter(key=>!personalEditor||key!=="team"||plan.team.length).filter('],
    ['field("Work item name","text",t.name', 'field(personalEditor?"Task name":"Work item name","text",t.name'],
    ['"My work views"', 'personalEditor?"Project views":"My work views"'],
    ['"For this initiative in this browser. List and Board appear under Tasks."', 'personalEditor?"Choose how to view this project. List and Board appear under Tasks.":"For this initiative in this browser. List and Board appear under Tasks."'],
    ['"Overview and Team stay available."', 'personalEditor?"Overview stays available.":"Overview and Team stay available."'],
    ['"Shared tabs"', 'personalEditor?"Project tabs":"Shared tabs"'],
    ['"Hiding a shared tab keeps its records. Shared changes apply to this "+initiativeName(plan.type)+"."', 'personalEditor?"Hiding a tab keeps its contents.":"Hiding a shared tab keeps its records. Shared changes apply to this "+initiativeName(plan.type)+"."'],
    ["function openPlan() {","function openPlan() {\n  if(personalEditor)return openPersonalProject();"],
    ["const publicStarter=gallery&&","const publicStarter=gallery&&!personalEditor&&"],
    ["const pristinePlan=()=>editing&&","const pristinePlan=()=>editing&&!personalEditor&&"],
    ['get("newPlan").hidden=start||!!shared;', 'get("newPlan").hidden=start||!!shared||!!personalEditor;'],
    ["const base=editableWeek();\n  if(item)item=base.tasks.find", "const base=editableWeek();\n  if(personalEditor&&!item&&!group&&sectionNames(base).length===1)group=sectionNames(base)[0];\n  if(item)item=base.tasks.find"],
  ]:[];
  labels.push(
    ['const defaultLayouts={show:["gantt","list","board"],', 'const defaultLayouts={show:Object.keys(workLayouts),'],
    [controls,controls+"\n  renderTaskCompletion();"],
    ["Employees","People"],["Proposed AI teammates","AI teammates"],
    [brand.name+" · Sign in to save a private copy","Sign in to save a private copy"],
    ["Choose a starting point. Add your team and set the timeline.","Explore the editable examples or start your own plan. Changes stay in this browser until you save online."]
  );
  // Each static build accepts messages from its own origin only.
  if(branded)labels.push(
    ['location.origin==="https://rudi-projects-demo.pages.dev"','location.origin==="https://demo.'+brand.subdomain+'.learnrudi.com"'],
    ['window.open(workspaceAPI+"/save",','window.open(workspaceAPI+"/save/demo",']
  );
  return adaptTemplate(html,labels);
}

// Limit the wording change to the generic gallery's picker template. The
// portfolio, hosted picker and saved task text never pass through this adapter.
export function demoPicker(script){
  const labels=["Initiatives","Search initiatives","Initiatives · ","No matching initiatives",
    "Edit initiative brief and dates","Choose an initiative","Switch initiative","Switch initiative, "];
  return adaptTemplate(script,labels.map(label=>{
    const from=JSON.stringify(label);
    const to=from.replace("an initiative","a project").replace("initiative","project").replace("Initiative","Project");
    return [from,"(personalEditor?"+to+":"+from+")"];
  }));
}

function adaptTemplate(html,labels){
  for(const [from,to] of labels){
    if(html.split(from).length!==2)throw Error("Check the public editor template "+from);
    html=html.replace(from,()=>to);
  }
  return html;
}
