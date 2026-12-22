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
  const examples=JSON.stringify(examplePlans()).replaceAll("<","\\u003c");
  const gallery=readFileSync(new URL("src/examples.html",root),"utf8").replace("__EXAMPLE_DATA__",()=>examples);
  const theme=readFileSync(new URL("src/examples.css",root),"utf8");
  return page({theme}).replace("<!-- EXAMPLES -->",()=>gallery);
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL("index.html",root),build());
}
