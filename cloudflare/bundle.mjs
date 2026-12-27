import {build as bundle} from "esbuild";
import {pdfAsset,pdfPolicy} from "../src/pdf-assets.mjs";
import {page} from "../src/shell.mjs";
import {portfolioAssets,pickerScript,pickerStyles} from "./portfolio-assets.mjs";
import {createHash} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {mkdirSync,writeFileSync,readFileSync} from "node:fs";

export async function workerBundle(){
  const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
  const post=read("../src/same-origin-post.mjs")+"\n";
  const portalScript=post+'const PUBLIC_GALLERY="https://rudi-projects-demo.pages.dev";\n'+read("../src/team-table.mjs")+"\n"+["dashboard.mjs","dashboard-overview.mjs","dashboard-portfolio.mjs","dashboard-settings.mjs"].map(read).join("\n")+"\n"+read("dashboard-clients.mjs")+"\n"+read("workspace-switcher.mjs")+"\n"+read("share-panel.mjs")+"\n"+read("workspace-page.mjs");
  if(/<\/script/i.test(portalScript))throw Error("Unsafe portal script");
  const portalHash=createHash("sha256").update(portalScript).digest("base64");
  const wordmark=Buffer.from(read("../assets/rudi-wordmark.svg")).toString("base64");
  const fileScript=post+read("file-page.mjs");
  if(/<\/script/i.test(fileScript))throw Error("Unsafe file script");
  const fileHash=createHash("sha256").update(fileScript).digest("base64");
  const controls=read("../src/controls.css");
  const workspacePage=name=>read(name).replace("WORDMARK",wordmark).replace("<style>",()=>"<style>\n"+controls);
  const fileHTML=workspacePage("file-page.html").replace("FILES_SCRIPT",()=>fileScript);
  const signInHTML=workspacePage("workspace-signin.html");
  const portalHTML=workspacePage("workspace-page.html").replace("DASHBOARD_CSS",()=>read("../src/team-table.css")+"\n"+read("dashboard.css")+"\n"+read("dashboard-overview.css")+"\n"+read("dashboard-clients.css")+"\n"+read("workspace-switcher.css"))
    .replace("PORTAL_SCRIPT",()=>portalScript);
  const portfolio=portfolioAssets();
  const activity=pickerScript()+"\n"+read("activity-panel.mjs")+"\n"+read("permissions-panel.mjs")+"\n"+read("file-panel.mjs");
  if(/<\/script/i.test(activity))throw Error("Unsafe activity script");
  const template=page({hostedPDF:true,theme:read("file-panel.css")+pickerStyles()}).replace(/<script type="module">([\s\S]*?)<\/script>/,(_,script)=>
    '<script type="module">'+script+"\n"+activity+"</script>").replace("<body>",'<body data-project-host="cloudflare"><!-- PROJECT CHOICES -->');
  const source=template.split('<script type="module">')[1].split("</script>")[0];
  const scriptHash=createHash("sha256").update(source).digest("base64");
  const result=await bundle({
    absWorkingDir:fileURLToPath(new URL("../",import.meta.url)),
    entryPoints:[fileURLToPath(new URL("worker.mjs",import.meta.url))],
    bundle:true,format:"esm",platform:"browser",target:"es2022",write:false,
    define:{PDF_ASSET:JSON.stringify(pdfAsset),PDF_POLICY:JSON.stringify(pdfPolicy),PORTFOLIO_HTML:JSON.stringify(portfolio.html),PORTFOLIO_CSP:JSON.stringify(portfolio.csp),
      FILES_HTML:JSON.stringify(fileHTML),FILES_HASH:JSON.stringify(fileHash),
      WORKSPACE_SIGN_IN:JSON.stringify(signInHTML),PORTAL_HTML:JSON.stringify(portalHTML),
      PORTAL_HASH:JSON.stringify(portalHash),PROJECTS_EDITOR:JSON.stringify(template),PROJECTS_SCRIPT_HASH:JSON.stringify(scriptHash)}
  });
  return result.outputFiles[0].text;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const dir=new URL("../dist/cloudflare/",import.meta.url);
  mkdirSync(dir,{recursive:true});
  writeFileSync(new URL("worker.mjs",dir),await workerBundle());
  console.log("Built dist/cloudflare/worker.mjs");
}
