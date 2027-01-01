// Keep Pages generic. Only the dedicated Workspace demo host includes reviewed company releases.
import {companyFolder,companyRelease,withCompanyDemos} from "./retain-demo.mjs";
import {createHash} from "node:crypto";
import {closeSync,mkdirSync,openSync,readFileSync,realpathSync,rmdirSync,unlinkSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {pathToFileURL} from "node:url";
import {galleryPage,exampleStyles} from "./package.mjs";
import {demoSamples} from "./demo-samples.mjs";
import {demoEditor,demoGallery,demoLogin,demoPicker} from "./demo-page.mjs";
import {migrationEditor,workspacePaths} from "./demo-routes.mjs";
import {staticDemoFiles} from "./demo-delivery.mjs";
import {demoWorkspace} from "./demo-workspace.mjs";
import {pdfPolicy} from "../src/pdf-assets.mjs";
import {planReader} from "../src/shell.mjs";
import {pickerScript,pickerStyles,portfolioAssets} from "../cloudflare/portfolio-assets.mjs";

function genericFiles(branded){
  const read=file=>readFileSync(new URL(file,import.meta.url),"utf8");
  const navigation=["demo-spaces.mjs","demo-navigation.mjs"].map(read).join("\n");
  const samples=read("demo-plans.mjs");
  const theme=["demo-home.css","demo-spaces.css"].map(read).join("\n");
  const plans=demoSamples();
  const portfolio=portfolioAssets({theme:exampleStyles()+theme,examples:plans,loader:planReader()+"\n"+samples+
    "\n"+navigation+"\nqueueMicrotask(demoHeader);"+
    '\nconst portfolioData={links:demoLinks,projects:demoProjects(JSON.parse(get("schedule-data").textContent).examples)};'});
  portfolio.html=portfolio.html.replace("</header>",()=>'<div class="actions">'+demoLogin+'</div></header>');
  const workspace=demoWorkspace(plans,demoLogin);
  const landing=`if(location.pathname==="/"){
    const query=new URLSearchParams(location.search);
    if(query.has("examples"))history.replaceState(null,"","/?draft="+crypto.randomUUID());
    else if(!query.has("personal")&&!query.has("example")&&!query.has("draft")&&!query.has("new")&&location.hash!=="#draft"){
      document.documentElement.hidden=true;
      location.replace("/workspace"+location.hash);
    }
  }`;
  const script=[demoPicker(pickerScript()),samples,navigation,read("demo-completion.mjs"),read("demo-personal-data.mjs"),
    read("demo-personal-editor.mjs"),read("demo-home.mjs")].join("\n");
  const html=galleryPage({script,styles:pickerStyles()+theme+read("demo-completion.css"),portfolio:true,samples:plans,
    prepareGallery:demoGallery,prepareEditor:page=>demoEditor(page,branded,true).replace("<head>",()=>"<head><script>"+landing+"</script>")});
  const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  if(!source||!html.includes('id="baseline">null</script>')||!html.includes('id="exampleData"'))
    throw Error("Expected the standalone sample gallery.");
  const hash=script=>createHash("sha256").update(script).digest("base64");
  const dashboard=workspace.split('<script type="module">')[1].split("</script>")[0];
  const headers=`/*
  Content-Security-Policy: default-src 'none'; script-src 'sha256-${hash(landing)}' 'sha256-${hash(source)}' 'sha256-${hash(dashboard)}' 'sha256-${portfolio.hash}' ${pdfPolicy}; style-src 'unsafe-inline'; img-src data: blob:; frame-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cache-Control: ${branded?"public, no-cache, no-transform":"no-cache"}
`;
  const missing='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found</title><p>Page not found. <a href="/workspace">Open RUDI Workspace</a></p></html>';
  return {"index.html":html,"workspace.html":workspace,"portfolio.html":portfolio.html,"_headers":headers,"404.html":missing};
}

export function demoFiles({branded=false,folder}={}){
  const generic=genericFiles(branded);
  return branded?withCompanyDemos(generic,folder):generic;
}

function release(options,folder){
  if(!options.length)return {files:demoFiles()};
  if(options.length===1&&options[0]==="--company-host")return {files:demoFiles({branded:true,folder}),nested:true};
  const [host,flag,slug,source,approved]=options;
  if(host!=="--workspace-host")throw Error("Expected --workspace-host");
  if(options.length===1)return {files:demoFiles({branded:true,folder})};
  if(options.length!==5||flag!=="--company"||!slug||!source||!approved)
    throw Error("Expected --workspace-host --company <slug> <reviewed.html> <approved-sha256>");
  return companyRelease(genericFiles(true),{slug,source,approved},folder);
}

export function packageDemo([directory,...options],folder=companyFolder){
  if(!directory)throw Error("Provide a new output directory for the public demo.");
  if(options.length&&realpathSync(dirname(directory))===realpathSync(folder))
    throw Error("Build the site outside the company catalog");
  const {files:source,register,slug,nested}=release(options,folder);
  const files=nested?workspacePaths(staticDemoFiles(source,migrationEditor)):staticDemoFiles(source);
  mkdirSync(directory);
  const created=[];
  try{
    if(nested)mkdirSync(join(directory,"workspace"));
    for(const [name,contents] of Object.entries(files)){
      const path=join(directory,name);
      const fd=openSync(path,"wx");
      created.push(path);
      try{writeFileSync(fd,contents);}finally{closeSync(fd);}
    }
    register?.();
  }catch(error){
    for(const path of created)unlinkSync(path);
    if(nested)rmdirSync(join(directory,"workspace"));
    rmdirSync(directory);
    throw error;
  }
  return slug;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const added=packageDemo(process.argv.slice(2));
  if(added)console.log("Registered /"+added+". Include the assets/company-demos changes in the release PR.");
}
