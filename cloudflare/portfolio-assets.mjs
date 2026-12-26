import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {page} from "../src/shell.mjs";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
export const pickerStyles=()=>read("portal-switcher.css");
export const pickerScript=()=>read("portal-navigation.mjs")+"\n"+read("portal-switcher.mjs");

// Hosted editors inject a schedule-only projection at request time.
// The public gallery supplies its built-in examples at build time instead.
export function portfolioAssets({theme="",examples,loader=""}={}){
  const script=read("portal-navigation.mjs")+"\n"+(loader||
    'const portfolioData=JSON.parse(get("schedule-data").textContent);')+"\n"+read("portfolio-dependencies.mjs")+"\n"+read("portfolio.mjs");
  let html=page({reviewed:{workspace:{},examples},scheduleAdapter:script,
    theme:theme+pickerStyles()+read("portfolio.css")});
  if(!examples){
    html=html.replace(/(id="schedule-data">)[^<]+/,"$1~PORTFOLIO_DATA~");
    if(!html.includes("~PORTFOLIO_DATA~"))throw Error("Unexpected schedule template");
  }
  const source=html.split('<script type="module">')[1].split("</script>")[0];
  const hash=createHash("sha256").update(source).digest("base64");
  const csp="default-src 'none'; "+(examples?"":"connect-src 'self'; ")+"img-src data:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+"'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  return {html,hash,csp};
}
