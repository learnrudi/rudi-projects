import {readFileSync} from "node:fs";
import {exampleNav} from "./package.mjs";

const brand=JSON.parse(readFileSync(new URL("./product-brand.json",import.meta.url)));
const href="https://"+brand.subdomain+".learnrudi.com/";

export function demoNav(){
  return exampleNav()
    .replace('id="backToExamples"','id="backToExamples" aria-label="All examples"')
    .replace(">Project<",">Projects<").replace(">Campaign<",">Campaigns<").replace(">Role<",">Operations<")
    .replace("</nav>",'<a class="demoLogin" href="'+href+'" target="_blank" rel="noopener noreferrer">Sign in</a></nav>');
}

export function demoGallery(html){
  return html
    .replace("Open role example","Open operation example")
    .replace(">Role<",">Operations<").replace("Open role ", "Open operation ")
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
export function demoEditor(html,branded=false){
  const labels=[
    ["New role","New operation"],["Role brief","Operation brief"],["Role-wide","Operation-wide"],
    ["View role documents","View operation documents"],["Role schedule","Operation schedule"],
    ["start of the role.","start of the operation."],["Job responsibilities","Responsibilities"],
    ["Employees","People"],["Proposed AI teammates","AI teammates"],
    [brand.name+" · Sign in to save a private copy","Sign in to save a private copy"],
    ["Choose a starting point. Add your team and set the timeline.","Explore the editable examples or start your own plan. Changes stay in this browser until you save online."],
    ['"Restore the original "+type+', '"Restore the original "+demoType(type)+'],
    ['" · Edit "+plan.type+', '" · Edit "+demoType(plan.type)+'],
    ['"Create "+type:', '"Create "+demoType(type):'],
    ['"Hiding a tab keeps its records. Changes apply to this "+plan.type+', '"Hiding a tab keeps its records. Changes apply to this "+demoType(plan.type)+'],
    ['type[0].toUpperCase()+type.slice(1)','demoTitle(type)'],
    ['plan.type[0].toUpperCase()+plan.type.slice(1)','demoTitle(plan.type)']
  ];
  // Each static build accepts messages from its own origin only.
  if(branded)labels.push(
    ['location.origin==="https://rudi-projects-demo.pages.dev"','location.origin==="https://demo.'+brand.subdomain+'.learnrudi.com"'],
    ['window.open(workspaceAPI+"/save",','window.open(workspaceAPI+"/save/demo",']
  );
  for(const [from,to] of labels){
    if(html.split(from).length!==2)throw Error("Check the public editor label "+from);
    html=html.replace(from,()=>to);
  }
  return html;
}
