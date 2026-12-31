import {stampBuild} from "./release-fingerprint.mjs";
import {workspacePage,workspaceAssets} from "./workspace-assets.mjs";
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
  const {html:portalHTML,hash:portalHash}=workspaceAssets();
  const fileScript=post+read("file-page.mjs");
  if(/<\/script/i.test(fileScript))throw Error("Unsafe file script");
  const fileHash=createHash("sha256").update(fileScript).digest("base64");
  const fileHTML=workspacePage("file-page.html").replace("FILES_SCRIPT",()=>fileScript);
  const signInHTML=workspacePage("workspace-signin.html");
  const portfolio=portfolioAssets();
  const activity=pickerScript()+"\n"+read("activity-panel.mjs")+"\n"+read("version-picker.mjs")+"\n"+read("versions-panel.mjs")+"\n"+read("access-layout.mjs")+"\n"+read("permissions-panel.mjs")+"\n"+read("file-panel.mjs");
  if(/<\/script/i.test(activity))throw Error("Unsafe activity script");
  const template=page({hostedPDF:true,theme:read("versions-panel.css")+read("file-panel.css")+pickerStyles()+read("access-layout.css")+read("operation-browser.css")}).replace(/<script type="module">([\s\S]*?)<\/script>/,(_,script)=>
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
  return stampBuild(result.outputFiles[0].text);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const dir=new URL("../dist/cloudflare/",import.meta.url);
  mkdirSync(dir,{recursive:true});
  writeFileSync(new URL("worker.mjs",dir),await workerBundle());
  console.log("Built dist/cloudflare/worker.mjs");
}
