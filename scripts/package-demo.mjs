// Ship a fresh standalone gallery. Never copy a checkout, launch receipt or saved plan.
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {galleryPage,exampleNav,exampleStyles} from "./package.mjs";
import {examplePlans} from "./examples.mjs";
import {pdfPolicy} from "../src/pdf-assets.mjs";
import {planReader} from "../src/shell.mjs";
import {pickerScript,pickerStyles,portfolioAssets} from "../cloudflare/portfolio-assets.mjs";

export function demoFiles(){
  const samples=readFileSync(new URL("./demo-plans.mjs",import.meta.url),"utf8");
  const portfolio=portfolioAssets({theme:exampleStyles(),examples:examplePlans(),loader:planReader()+"\n"+samples+
    '\nget("backToExamples").href=demoLinks.home;'+
    '\nconst portfolioData={links:demoLinks,projects:demoProjects(JSON.parse(get("schedule-data").textContent).examples)};'});
  const nav=exampleNav().replace(" hidden","").replaceAll('href="?','href="/?');
  portfolio.html=portfolio.html.replace('<body class="readOnly">',()=>'<body class="readOnly">'+nav);
  const script=pickerScript()+"\n"+samples+
    '\nif(gallery&&get("exampleNav")?.parentElement===document.body)mountProjectPicker(demoProjects(JSON.parse(get("exampleData").textContent)),demoLinks);';
  const styles=pickerStyles()+
    '.galleryTitle .demoPortfolio,.galleryTitle .demoPortfolio span{color:var(--action);font-size:14px;font-weight:600;text-decoration:none}'+
    '.galleryTitle .demoPortfolio:hover{text-decoration:underline}';
  const html=galleryPage({script,styles,portfolio:true});
  const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  if(!source||!html.includes('id="baseline">null</script>')||!html.includes('id="exampleData"'))
    throw Error("Expected the standalone sample gallery.");
  const hash=createHash("sha256").update(source).digest("base64");
  const headers=`/*
  Content-Security-Policy: default-src 'none'; script-src 'sha256-${hash}' 'sha256-${portfolio.hash}' ${pdfPolicy}; style-src 'unsafe-inline'; img-src data: blob:; frame-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cache-Control: no-cache
`;
  const missing='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found</title><p>Page not found. <a href="/">Open RUDI Workforce examples</a></p></html>';
  return {"index.html":html,"portfolio.html":portfolio.html,"_headers":headers,"404.html":missing};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const directory=process.argv[2];
  if(!directory)throw Error("Provide a new output directory for the public demo.");
  const files=demoFiles();
  mkdirSync(directory);
  for(const [name,contents] of Object.entries(files))writeFileSync(join(directory,name),contents,{flag:"wx"});
}
