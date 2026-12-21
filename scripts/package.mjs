import {decodePlan,encodePlan} from "../src/plan.mjs";
import {viewer} from "../src/publish.mjs";
import {readFileSync, writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const root = new URL("../",import.meta.url);
const read = (name, type="utf8") => readFileSync(new URL(name,root),type);
export function build(options) {
  if (options?.mode==="editor") {
    const {plan,edition}=decodePlan(options.snapshot);
    const safe=encodePlan(plan,edition);
    return build().replace('id="baseline">null</script>',()=>'id="baseline">'+safe+'</script>');
  }
  if (options !== undefined) {
    if (options.mode!==undefined && options.mode!=="view") throw Error("Unknown export mode.");
    return viewer(options);
  }
  const body=read("src/template.html");
  const styles=read("src/layout.css");
  const code=read("src/plan.mjs")+"\n"+read("src/tabs.mjs")+"\n"+read("src/links.mjs")+"\n"+read("src/view.mjs");
  if (/<\/script/i.test(code) || /<\/style/i.test(styles)) throw Error("Unsafe inline content.");
  return body.replace("__RUDI_WORDMARK__",()=>read("assets/rudi-wordmark.svg","base64"))
    .replace("<!-- STYLES -->",()=>"<style>\n"+styles+"</style>")
    .replace("<!-- SCRIPTS -->",()=>'<script type="module">\n'+code+'</script>');
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL("index.html",root),build());
}
