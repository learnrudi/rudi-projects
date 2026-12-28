// Ship a fresh standalone gallery. Never copy a checkout, launch receipt or saved plan.
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {galleryPage,exampleStyles} from "./package.mjs";
import {demoSamples} from "./demo-samples.mjs";
import {demoEditor,demoGallery,demoNav} from "./demo-page.mjs";
import {pdfPolicy} from "../src/pdf-assets.mjs";
import {planReader} from "../src/shell.mjs";
import {pickerScript,pickerStyles,portfolioAssets} from "../cloudflare/portfolio-assets.mjs";

export function demoFiles({branded=false}={}){
  const samples=readFileSync(new URL("./demo-plans.mjs",import.meta.url),"utf8");
  const theme=readFileSync(new URL("./demo-home.css",import.meta.url),"utf8");
  const plans=demoSamples();
  const portfolio=portfolioAssets({theme:exampleStyles()+theme,examples:plans,loader:planReader()+"\n"+samples+
    '\nget("backToExamples").href=demoLinks.home;'+
    '\nconst portfolioData={links:demoLinks,projects:demoProjects(JSON.parse(get("schedule-data").textContent).examples)};'});
  const nav=demoNav().replace(" hidden","").replaceAll('href="?','href="/?');
  portfolio.html=portfolio.html.replace('<body class="readOnly">',()=>'<body class="readOnly">'+nav);
  const script=[pickerScript(),samples,readFileSync(new URL("./demo-home.mjs",import.meta.url),"utf8")].join("\n");
  const html=galleryPage({script,styles:pickerStyles()+theme,portfolio:true,samples:plans,
    prepareGallery:demoGallery,prepareEditor:page=>demoEditor(page,branded)});
  const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  if(!source||!html.includes('id="baseline">null</script>')||!html.includes('id="exampleData"'))
    throw Error("Expected the standalone sample gallery.");
  const hash=createHash("sha256").update(source).digest("base64");
  const headers=`/*
  Content-Security-Policy: default-src 'none'; script-src 'sha256-${hash}' 'sha256-${portfolio.hash}' ${pdfPolicy}; style-src 'unsafe-inline'; img-src data: blob:; frame-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cache-Control: ${branded?"public, no-cache, no-transform":"no-cache"}
`;
  const missing='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found</title><p>Page not found. <a href="/">Open RUDI Workspace examples</a></p></html>';
  return {"index.html":html,"portfolio.html":portfolio.html,"_headers":headers,"404.html":missing};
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
