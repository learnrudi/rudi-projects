import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const wordmark=()=>readFileSync(new URL("../assets/rudi-wordmark.svg",import.meta.url),"base64");
const common=["display.mjs","visibility.mjs","surface.mjs","timeline.mjs"];
const editor=["plan.mjs","tabs.mjs","links.mjs","settings.mjs","view.mjs","records.mjs","session.mjs"];

function moduleText(name){
  const source=read(name);
  // The standalone document already includes display.mjs in this module scope.
  return name==="plan.mjs"?source.replace(/^import \{[^}]+\} from "\.\/display\.mjs";\nexport \{[^}]+\};\n/,""):source;
}
export function page({reviewed,theme=""}={}){
  const editing=reviewed===undefined;
  const files=common.concat(editing?editor:["viewer.js"]);
  const js="const editing="+editing+";\n"+files.map(moduleText).join("\n");
  const css=[read("layout.css"),read("branding.css"),theme].join("\n");
  if(/<\/script/i.test(js)||/<\/style/i.test(css))throw Error("Unsafe inline content.");
  let html=read("template.html").replace(/<!-- EDIT -->([\s\S]*?)<!-- \/EDIT -->/g,(_,part)=>editing?part:"");
  if(!editing){
    const hash=createHash("sha256").update(js).digest("base64");
    const csp="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+"'; base-uri 'none'; form-action 'none'";
    html=html.replace("<head>",()=>'<head>\n<meta name="referrer" content="no-referrer">\n<meta http-equiv="Content-Security-Policy" content="'+csp+'">')
      .replace("<body>",'<body class="readOnly">')
      .replace(/<button type="button" id="projectSettings"[^>]*>(.*?)<svg.*?<\/svg><\/button>/,'<span id="projectSettings">$1</span>')
      .replace("<!-- VIEW ACTIONS -->",reviewed.workspace?"":'<div class="actions"><button id="details" aria-expanded="false">Details</button></div>');
  }
  const data=editing?"":'<script type="application/json" id="schedule-data">'+
    JSON.stringify(reviewed).replaceAll("<","\\u003c")+'</script>\n';
  return html.replace("__RUDI_WORDMARK__",wordmark)
    .replace("<!-- STYLES -->",()=>"<style>\n"+css+"</style>")
    .replace("<!-- SCRIPTS -->",()=>data+'<script type="module">'+js+'</script>');
}
