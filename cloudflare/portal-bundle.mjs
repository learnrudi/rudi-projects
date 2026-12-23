import {build} from "esbuild";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {page} from "../src/shell.mjs";

// The Worker contains no organization data. Every portal uses the same module.
export async function portalBundle(){
  const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
  const navigation=read("portal-navigation.mjs")+"\n";
  const extra=navigation+read("portal-switcher.mjs")+"\n"+read("activity-panel.mjs")+"\n"+read("permissions-panel.mjs");
  if(/<\/script/i.test(extra))throw Error("Unsafe owner script");
  const theme="/* PORTAL_THEME */";
  const viewer=page({reviewed:{workspace:{}},theme,portal:true}).replace(/(id="schedule-data">)[^<]+/,"$1~REVIEWED_DATA~");
  const editor=page({theme:theme+read("portal-switcher.css")}).replace(/<script type="module">([\s\S]*?)<\/script>/,(_,script)=>
    '<script type="module">'+script+"\n"+extra+"</script>").replace("<body>",
    '<body data-project-host="cloudflare" data-client-portal="true" data-project-role="owner" data-permissions="~PORTAL_MODE~" data-activity="enabled" data-manager-id="~PLAN_NUMBER~"><!-- PORTAL PROJECTS -->');
  const js=editor.split('<script type="module">')[1].split("</script>")[0];
  const hash=createHash("sha256").update(js).digest("base64");
  const csp="default-src 'none'; connect-src 'self'; img-src data: blob:; frame-src blob:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+"'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  if(!viewer.includes("~REVIEWED_DATA~")||!editor.includes("~PLAN_NUMBER~")||!editor.includes('id="baseline">null</script>'))
    throw Error("Unexpected portal template");
  const portfolio=page({reviewed:{workspace:{}},scheduleAdapter:navigation+read("portfolio.mjs"),
    theme:theme+read("portal-switcher.css")+read("portfolio.css")})
    .replace(/(id="schedule-data">)[^<]+/,"$1~PORTFOLIO_DATA~");
  if(!portfolio.includes("~PORTFOLIO_DATA~"))throw Error("Unexpected schedule template");
  const script=portfolio.split('<script type="module">')[1].split("</script>")[0];
  const digest=createHash("sha256").update(script).digest("base64");
  const portfolioCsp="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-"+digest+"'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  const result=await build({entryPoints:[fileURLToPath(new URL("portal-worker.mjs",import.meta.url))],
    absWorkingDir:fileURLToPath(new URL("../",import.meta.url)),bundle:true,write:false,platform:"browser",
    format:"esm",target:"es2022",define:{PORTAL_TEMPLATES:JSON.stringify({editor,viewer,csp,portfolio,portfolioCsp})}});
  return result.outputFiles[0].text;
}
