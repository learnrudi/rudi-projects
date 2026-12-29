// Keep Pages generic. Only the dedicated Workspace demo host includes reviewed company releases.
import {withCompanyDemos} from "./retain-demo.mjs";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {galleryPage,exampleStyles} from "./package.mjs";
import {demoSamples} from "./demo-samples.mjs";
import {demoEditor,demoGallery,demoLogin} from "./demo-page.mjs";
import {demoWorkspace} from "./demo-workspace.mjs";
import {pdfPolicy} from "../src/pdf-assets.mjs";
import {planReader} from "../src/shell.mjs";
import {pickerScript,pickerStyles,portfolioAssets} from "../cloudflare/portfolio-assets.mjs";

export function demoFiles({branded=false}={}){
  const navigation=readFileSync(new URL("./demo-navigation.mjs",import.meta.url),"utf8");
  const samples=readFileSync(new URL("./demo-plans.mjs",import.meta.url),"utf8");
  const theme=readFileSync(new URL("./demo-home.css",import.meta.url),"utf8");
  const plans=demoSamples();
  const portfolio=portfolioAssets({theme:exampleStyles()+theme,examples:plans,loader:planReader()+"\n"+samples+
    "\n"+navigation+"\nqueueMicrotask(demoHeader);"+
    '\nconst portfolioData={links:demoLinks,projects:demoProjects(JSON.parse(get("schedule-data").textContent).examples)};'});
  portfolio.html=portfolio.html.replace("</header>",()=>'<div class="actions">'+demoLogin+'</div></header>');
  const workspace=demoWorkspace(plans,demoLogin);
  const landing=`if(location.pathname==="/"){
    const query=new URLSearchParams(location.search);
    if(query.has("examples"))history.replaceState(null,"","/?draft="+crypto.randomUUID());
    else if(!query.has("example")&&!query.has("draft")&&!query.has("new")&&location.hash!=="#draft"){
      document.documentElement.hidden=true;
      location.replace("/workspace"+location.hash);
    }
  }`;
  const script=[pickerScript(),samples,navigation,readFileSync(new URL("./demo-home.mjs",import.meta.url),"utf8")].join("\n");
  const html=galleryPage({script,styles:pickerStyles()+theme,portfolio:true,samples:plans,
    prepareGallery:demoGallery,prepareEditor:page=>demoEditor(page,branded).replace("<head>",()=>"<head><script>"+landing+"</script>")});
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
  const generic={"index.html":html,"workspace.html":workspace,"portfolio.html":portfolio.html,"_headers":headers,"404.html":missing};
  return branded?withCompanyDemos(generic):generic;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const directory=process.argv[2];
  if(!directory)throw Error("Provide a new output directory for the public demo.");
  const option=process.argv[3];
  if(process.argv.length>4||option!==undefined&&option!=="--workspace-host")throw Error("Expected --workspace-host");
  const files=demoFiles({branded:option==="--workspace-host"});
  mkdirSync(directory);
  for(const [name,contents] of Object.entries(files))writeFileSync(join(directory,name),contents,{flag:"wx"});
}
