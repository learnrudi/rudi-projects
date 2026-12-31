import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";

import {pdfAsset,pdfDigest,pdfPolicy} from "./pdf-assets.mjs";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const wordmark=()=>readFileSync(new URL("../assets/rudi-wordmark.svg",import.meta.url),"base64");
const common=["display.mjs","visibility.mjs","document-table.mjs","library-grid.mjs","library-thumbnails.mjs","file-preview.mjs","preview-controls.mjs","pdf-engine.mjs","pdf-reader.mjs","pdf-search.mjs","office-preview.mjs","view-controls.mjs","team-table.mjs","surface.mjs","filters.mjs","timeline.mjs","cloud-calendar.mjs"];
const editor=["task-documents.mjs","library-layout.mjs","weekly.mjs","prerequisites.mjs","request-files.mjs","workflows.mjs","plan.mjs","tabs.mjs","task-board.mjs","work-calendar.mjs","links.mjs","settings.mjs","access.mjs","member-drawer.mjs","member-badges.mjs","role.mjs","workflow-panel.mjs","operation-work.mjs","task-retirement.mjs","view.mjs","insights.mjs","delivery-review.mjs","records.mjs","campaign.mjs",
  "task-manager.mjs","prerequisite-picker.mjs","prerequisite-marks.mjs","manager-panel.mjs","overview-editor.mjs","overview.mjs","online.mjs","session.mjs"];

const shared=["workflows.mjs","weekly.mjs","prerequisites.mjs","plan.mjs","task-manager.mjs"];
function moduleText(name){
  const source=read(name);
  // The standalone document already includes these modules in the same scope.
  if(shared.includes(name))
    return source.replace(/^import \{[^}]+\} from "\.\/(?:display|weekly|prerequisites|request-files|workflows)\.mjs";\n|^export \{[^}]+\};\n/gm,"");
  return source;
}
// The demo portfolio validates the same browser drafts as the sample editors.
export function planReader(){
  return ["weekly.mjs","prerequisites.mjs","request-files.mjs","workflows.mjs","plan.mjs"].map(moduleText).join("\n");
}
export function pageStyles({editing=false,connected=false,portal=false,theme=""}={}){
  return [read("layout.css"),read("controls.css"),read("branding.css"),read("cloud-calendar.css"),
    connected?read("task-interface.css"):"",read("workspace.css"),read("document-table.css"),
    editing||connected?read("insights.css"):"",read("design-system.css"),
    editing?read("campaign.css")+"\n"+read("role.css")+"\n"+read("workflow.css")+"\n"+read("member-drawer.css")+"\n"+read("manager.css")+"\n"+read("prerequisites.css"):"",read("phone.css"),!connected?read("overview.css"):"",read("file-preview.css"),read("library-grid.css"),editing?read("library-layout.css")+"\n"+read("task-documents.css")+"\n"+read("work-views.css")+"\n"+read("editor-toolbar.css"):"",portal?read("work-views.css"):"",read("team-table.css"),theme,read("select.css")].join("\n");
}

export function page({reviewed,theme="",connected=false,portal=false,hostedPDF=false,scheduleAdapter=""}={}){
  if(connected&&reviewed!==undefined)throw Error("A reviewed export cannot use the task service.");
  if(scheduleAdapter&&(connected||reviewed===undefined))throw Error("A schedule adapter requires a read-only page.");
  const editing=reviewed===undefined&&!connected;
  const reader=portal?["weekly.mjs","task-board.mjs","work-calendar.mjs","viewer-layouts.mjs"]:[];
  const files=common.concat(reader,editing||portal?["library-preference.mjs"]:[],editing||connected?["same-origin-post.mjs","assignment.mjs","tab-permissions.mjs"]:[],editing?editor:connected?["cloud-drag.mjs","team-interface.mjs","task-interface.mjs"]:scheduleAdapter?[]:["overview.mjs","viewer.js"]);
  const embed=(editing||portal)&&!hostedPDF?'<script id="pdfAsset" type="application/octet-stream">'+pdfAsset+'</script>':"";
  const js="const editing="+editing+";\nconst workLayoutsEnabled="+(editing||portal)+";\nconst pdfDigest="+JSON.stringify(pdfDigest)+";\n"+files.map(moduleText).join("\n")+(scheduleAdapter?"\n"+scheduleAdapter:"");
  const css=pageStyles({editing,connected,portal,theme});
  if(/<\/script/i.test(js)||/<\/style/i.test(css))throw Error("Unsafe inline content.");
  const access=connected?`<button id="projectAccess" type="button" title="Task access" aria-label="Access" aria-haspopup="dialog" hidden>
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>
  </button>`:"";
  let html=read("template.html")
    .replace(/<!-- HEADER ACTIONS -->([\s\S]*?)<!-- \/HEADER ACTIONS -->/,(_,part)=>editing||connected?part:"")
    .replace("<!-- ACCESS ACTION -->",access)
    .replace(/<!-- EDIT -->([\s\S]*?)<!-- \/EDIT -->/g,(_,part)=>editing?part:"");
  if(!editing){
    const hash=createHash("sha256").update(js).digest("base64");
    const csp=(connected||portal||scheduleAdapter&&!reviewed.examples?"connect-src 'self'; ":"")+"default-src 'none'; img-src data: blob:; frame-src blob:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+"'"+(portal?" "+pdfPolicy:"")+"; base-uri 'none'; form-action 'none'";
    html=html.replace("<head>",()=>'<head>\n<meta name="referrer" content="no-referrer">\n<meta http-equiv="Content-Security-Policy" content="'+csp+'">')
      .replace("<body>",portal?'<body class="readOnly" data-library-portal="true">':'<body class="readOnly">')
      .replace(/<button type="button" id="projectSettings"[^>]*>(.*?)<svg.*?<\/svg><\/button>/,scheduleAdapter?"$&":'<span id="projectSettings">$1</span>')
      .replace("<!-- VIEW ACTIONS -->",connected||reviewed.workspace?"":'<div class="actions"><button id="details" aria-expanded="false">Details</button></div>');
  }
  const data=editing||connected?"":'<script type="application/json" id="schedule-data">'+
    JSON.stringify(reviewed).replaceAll("<","\\u003c")+'</script>\n';
  return html.replace("__RUDI_WORDMARK__",wordmark)
    .replace("<!-- STYLES -->",()=>"<style>\n"+css+"</style>")
    .replace("<!-- SCRIPTS -->",()=>embed+data+'<script type="module">'+js+'</script>');
}
