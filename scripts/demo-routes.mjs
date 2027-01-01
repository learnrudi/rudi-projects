// The existing branded host and Pages retain their original templates, paths
// and browser keys. Generate only the reviewed catalog on the new origin.
import {readFileSync} from "node:fs";

const migration=readFileSync(new URL("./demo-import.mjs",import.meta.url),"utf8");
const view='const search=chosen===samples[0]?"":"?view="+chosen.type;';
const copy=`const imported=new URLSearchParams(location.search).get("copy");
  const search=imported&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(imported)
    ?"?view="+chosen.type+"&copy="+imported
    :chosen===samples[0]?"":"?view="+chosen.type;`;

export function migrationEditor(html,company){
  const marker='get("exportPlan").onclick=exportPlan;';
  const scroll="const y=chart.scrollTop;";
  if(html.split(marker).length!==2||html.split(scroll).length!==2||company&&html.split(view).length!==2)
    throw Error("Check the public draft import template");
  const editor=company?html.replace(view,()=>copy):html;
  // Reading scrollTop forces layout during WebKit draft initialization.
  // Only a tab change needs the previous scroll position.
  return editor.replace(scroll,"const y=switching?chart.scrollTop:0;")
    .replace("Changes stay in this browser until you save online.",
      "Changes stay in this browser. Use More to export or import a draft.")
    .replace(marker,()=>marker+"\n"+migration);
}

export function workspacePaths(files){
  const pages=Object.keys(files).filter(name=>name.endsWith(".html")&&
    !["index.html","workspace.html","portfolio.html","404.html"].includes(name));
  if(!pages.length)throw Error("Missing reviewed company demos");
  for(const file of pages){
    const route="/"+file.slice(0,-5)+"\n";
    if(files._headers.split("\n"+route).length!==2)throw Error("Missing company header rule");
    files._headers=files._headers.replace("\n"+route,"\n/workspace"+route);
    files["workspace/"+file]=files[file];
    delete files[file];
  }
  return files;
}
