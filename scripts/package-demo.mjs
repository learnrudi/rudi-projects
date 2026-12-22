// Ship a fresh standalone gallery. Never copy a checkout, launch receipt or saved plan.
import {createHash} from "node:crypto";
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {build} from "./package.mjs";

export function demoFiles(){
  const html=build();
  const source=html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  if(!source||!html.includes('id="baseline">null</script>')||!html.includes('id="exampleData"'))
    throw Error("Expected the standalone sample gallery.");
  const hash=createHash("sha256").update(source).digest("base64");
  const headers=`/*
  Content-Security-Policy: default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data: blob:; frame-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cache-Control: no-cache
`;
  const missing='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found</title><p>Page not found. <a href="/">Open RUDI Projects examples</a></p></html>';
  return {"index.html":html,"_headers":headers,"404.html":missing};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const directory=process.argv[2];
  if(!directory)throw Error("Provide a new output directory for the public demo.");
  const files=demoFiles();
  mkdirSync(directory);
  for(const [name,contents] of Object.entries(files))writeFileSync(join(directory,name),contents,{flag:"wx"});
}
