// Offline exports must also work from a checkout with no installed dependencies.
// Run after updating the locked PDF.js package. CI compares uncompressed bytes.
import {readFileSync,writeFileSync} from "node:fs";
import {gzipSync} from "node:zlib";
import {pathToFileURL} from "node:url";

export function pdfSources(){
  const read=name=>readFileSync(new URL("../cloudflare/node_modules/pdfjs-dist/"+name,import.meta.url),"utf8");
  return JSON.stringify({main:read("build/pdf.min.mjs"),worker:read("build/pdf.worker.min.mjs"),license:read("LICENSE")});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  writeFileSync(new URL("../assets/pdfjs.gz",import.meta.url),gzipSync(pdfSources(),{level:9}));
}
