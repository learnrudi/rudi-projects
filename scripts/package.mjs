import {decodePlan,encodePlan,validateBranding} from "../src/plan.mjs";
import {viewer} from "../src/publish.mjs";
import {page} from "../src/shell.mjs";
import {examplePlans} from "./examples.mjs";
import {readFileSync,writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const root = new URL("../",import.meta.url);
export function build(options) {
  if (options?.mode==="editor") {
    const {plan,edition}=decodePlan(options.snapshot);
    const safe=encodePlan(plan,edition);
    const preset=options.branding?JSON.stringify(validateBranding(options.branding)).replace(/</g,"\\u003c"):"null";
    return page().replace('id="workspaceBrand">null</script>',()=>'id="workspaceBrand">'+preset+'</script>').replace('id="baseline">null</script>',()=>'id="baseline">'+safe+'</script>');
  }
  if (options !== undefined) {
    if (options.mode!==undefined && options.mode!=="view") throw Error("Unknown export mode.");
    return viewer(options);
  }
  return galleryPage();
}

export const exampleNav=()=>readFileSync(new URL("src/example-nav.html",root),"utf8").trim();
export const exampleStyles=()=>readFileSync(new URL("src/examples.css",root),"utf8");

export function galleryPage({styles="",script="",portfolio=false,samples=examplePlans(),prepareGallery,prepareEditor}={}){
  const examples=JSON.stringify(samples).replaceAll("<","\\u003c");
  let gallery=readFileSync(new URL("src/examples.html",root),"utf8");
  if(prepareGallery)gallery=prepareGallery(gallery);
  gallery=gallery.replace("__EXAMPLE_DATA__",()=>examples);
  gallery=gallery.replace("<!-- EXAMPLE NAV -->",exampleNav);
  const theme=exampleStyles();
  if(portfolio)gallery=gallery.replace("<span>Editable samples</span>",
    '<a class="demoPortfolio" href="/portfolio">Portfolio Gantt <span aria-hidden="true">→</span></a>');
  let html=page({theme:theme+styles});
  if(prepareEditor)html=prepareEditor(html);
  html=html.replace("<!-- EXAMPLES -->",()=>gallery);
  if(script){
    if(/<\/script/i.test(script))throw Error("Unsafe gallery script");
    html=html.replace(/(<script type="module">[\s\S]*?)<\/script>/,(_,start)=>start+"\n"+script+"</script>");
  }
  return html;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL("index.html",root),build());
}
