import {stampBuild} from "./release-fingerprint.mjs";
import {build} from "esbuild";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {pdfAsset,pdfPolicy} from "../src/pdf-assets.mjs";
import {workspaceAssets} from "./workspace-assets.mjs";
import {page} from "../src/shell.mjs";
import {portfolioAssets,pickerScript,pickerStyles} from "./portfolio-assets.mjs";

// The Worker contains no organization data. Every portal uses the same module.
export async function portalBundle(){
  const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
  const extra=pickerScript()+"\n"+read("activity-panel.mjs")+"\n"+read("access-layout.mjs")+"\n"+read("permissions-panel.mjs");
  if(/<\/script/i.test(extra))throw Error("Unsafe owner script");
  const theme="/* PORTAL_THEME */";
  const workspace=workspaceAssets({reviewed:true});
  const viewer=page({hostedPDF:true,reviewed:{workspace:{}},theme:theme+pickerStyles(),portal:true})
    .replace('aria-label="Plan view">','$&<!-- WORKSPACE LINK -->').replace(/(id="schedule-data">)[^<]+/,"$1~REVIEWED_DATA~");
  const editor=page({hostedPDF:true,theme:theme+pickerStyles()+read("access-layout.css")}).replace(/<script type="module">([\s\S]*?)<\/script>/,(_,script)=>
    '<script type="module">'+script+"\n"+extra+"</script>").replace("<body>",
    '<body data-project-host="cloudflare" data-client-portal="true" data-project-role="owner" data-permissions="~PORTAL_MODE~" data-activity="enabled" data-manager-id="~PLAN_NUMBER~"><!-- PORTAL PROJECTS -->');
  const js=editor.split('<script type="module">')[1].split("</script>")[0];
  const hash=createHash("sha256").update(js).digest("base64");
  const csp="default-src 'none'; connect-src 'self'; img-src data: blob:; frame-src blob:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+"' "+pdfPolicy+"; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  if(!viewer.includes("~REVIEWED_DATA~")||!editor.includes("~PLAN_NUMBER~")||!editor.includes('id="baseline">null</script>'))
    throw Error("Unexpected portal template");
  const {html:portfolio,csp:portfolioCsp}=portfolioAssets({theme});
  const result=await build({entryPoints:[fileURLToPath(new URL("portal-worker.mjs",import.meta.url))],
    absWorkingDir:fileURLToPath(new URL("../",import.meta.url)),bundle:true,write:false,platform:"browser",
    format:"esm",target:"es2022",define:{PORTAL_TEMPLATES:JSON.stringify({editor,viewer,csp,portfolio,portfolioCsp,pdfAsset,workspace})}});
  return stampBuild(result.outputFiles[0].text);
}
