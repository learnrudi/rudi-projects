import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const wordmark=()=>readFileSync(new URL("../assets/rudi-wordmark.svg",import.meta.url),"base64");
const common=["display.mjs","visibility.mjs","document-table.mjs","surface.mjs","filters.mjs","timeline.mjs","cloud-calendar.mjs"];
const editor=["weekly.mjs","plan.mjs","tabs.mjs","links.mjs","settings.mjs","access.mjs","role.mjs","view.mjs","insights.mjs","records.mjs",
  "task-manager.mjs","manager-panel.mjs","session.mjs"];

function moduleText(name){
  const source=read(name);
  // The standalone document already includes display.mjs in this module scope.
  if(name==="plan.mjs"||name==="weekly.mjs")
    return source.replace(/^import \{[^}]+\} from "\.\/(?:display|weekly)\.mjs";\n|^export \{[^}]+\};\n/gm,"");
  return source;
}
export function page({reviewed,theme="",connected=false}={}){
  if(connected&&reviewed!==undefined)throw Error("A reviewed export cannot use the task service.");
  const editing=reviewed===undefined&&!connected;
  const files=common.concat(editing||connected?["assignment.mjs"]:[],editing?editor:connected?["cloud-drag.mjs","team-interface.mjs","task-interface.mjs"]:["viewer.js"]);
  const js="const editing="+editing+";\n"+files.map(moduleText).join("\n");
  const css=[read("layout.css"),read("branding.css"),read("cloud-calendar.css"),connected?read("task-interface.css"):"",read("workspace.css"),read("document-table.css"),editing?read("role.css")+"\n"+read("insights.css")+"\n"+read("manager.css"):"",theme].join("\n");
  if(/<\/script/i.test(js)||/<\/style/i.test(css))throw Error("Unsafe inline content.");
  let html=read("template.html").replace(/<!-- EDIT -->([\s\S]*?)<!-- \/EDIT -->/g,(_,part)=>editing?part:"");
  if(!editing){
    const hash=createHash("sha256").update(js).digest("base64");
    const csp=(connected?"connect-src 'self'; ":"")+"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+"'; base-uri 'none'; form-action 'none'";
    html=html.replace("<head>",()=>'<head>\n<meta name="referrer" content="no-referrer">\n<meta http-equiv="Content-Security-Policy" content="'+csp+'">')
      .replace("<body>",'<body class="readOnly">')
      .replace(/<button type="button" id="projectSettings"[^>]*>(.*?)<svg.*?<\/svg><\/button>/,'<span id="projectSettings">$1</span>')
      .replace("<!-- VIEW ACTIONS -->",connected?'<div class="actions"><button id="accessSettings" aria-haspopup="dialog" hidden>Settings</button><button id="projectAccess" aria-haspopup="dialog" hidden>Access</button></div>':reviewed.workspace?"":'<div class="actions"><button id="details" aria-expanded="false">Details</button></div>');
  }
  const data=editing||connected?"":'<script type="application/json" id="schedule-data">'+
    JSON.stringify(reviewed).replaceAll("<","\\u003c")+'</script>\n';
  return html.replace("__RUDI_WORDMARK__",wordmark)
    .replace("<!-- STYLES -->",()=>"<style>\n"+css+"</style>")
    .replace("<!-- SCRIPTS -->",()=>data+'<script type="module">'+js+'</script>');
}
