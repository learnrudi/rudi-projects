// Compare checked-in application sources with a separately reviewed local registry.
// Never load code from the supplied directory or access plan records.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url));
const compiled=process.argv[3]==="--compiled";
if(process.argv.length!==(compiled?4:3))throw Error("Supply <registry-checkout> [--compiled].");
const registry=process.argv[2];
const stack=join(registry,"catalog/stacks/rudi-projects");
const read=(dir,file)=>readFileSync(join(dir,file),"utf8");
const app=JSON.parse(read(root,"manifest.json"));
const pack=JSON.parse(read(stack,"manifest.json"));
for(const key of ["name","version","id","provides","related"])assert.deepEqual(app[key],pack[key],key);
assert.equal(pack.version,JSON.parse(read(stack,"package.json")).version);
const index=JSON.parse(read(registry,compiled?"dist/index.json":"index.json")).packages[app.id];
assert.equal(index.version,app.version);
assert.deepEqual(index.provides,app.provides);
for(const name of ["src/online.mjs","src/tool-reference.mjs","src/workspace-documents.mjs","src/cli-mcp.md","src/select.css","src/workspace-tree.mjs","src/workflows.mjs","src/request-files.mjs","src/request-project.mjs","src/claude-attachment.mjs","src/workflow-panel.mjs","src/operation-work.mjs","src/workflow-tools.mjs","src/workflow.css",
  "src/editor-toolbar.css","src/work-views.css","src/task-board.mjs","src/task-retirement.mjs","src/work-calendar.mjs","src/viewer-layouts.mjs","src/delivery-review.mjs"]){
  assert.ok(index.inventory.files.some(f=>f.path===name),"Missing from the catalog inventory: "+name);
}
for(const name of ["online","mcp","initiative-actions","workspace","workspace-documents","owner-directory","team-table","tool-reference","task-manager","plan","workspace-tree","workflows","request-files","request-project","claude-attachment","file-preview","workflow-tools","workflow-panel","operation-work","surface","records","shell",
  "task-board","work-calendar","viewer-layouts","delivery-review","member-badges","weekly","serve","access","assignment","insights","timeline","filters","tabs","role","session","cloud-calendar","view","task-retirement","task-documents","library-layout","prerequisite-picker","overview"]){
  const file="src/"+name+".mjs";
  const source=name==="shell"?read(root,file).replace("../assets/rudi-wordmark.svg","./rudi-wordmark.svg"):read(root,file);
  assert.ok(source===read(stack,file),"Different implementations in "+file);
}
assert.equal(read(root,"src/workflow.css"),read(stack,"src/workflow.css"));
for(const file of ["portfolio.mjs","portfolio.css"]){
  assert.equal(read(root,"cloudflare/"+file),read(stack,"src/portfolio/"+file));
}
assert.equal(read(root,"scripts/examples.mjs").replaceAll('"../src/','"./'),read(stack,"src/examples.mjs"));
for(const file of ["viewer.js","layout.css","role.css","task-documents.css","select.css","editor-toolbar.css","work-views.css","workspace.css","phone.css","template.html"]){
  assert.equal(read(root,"src/"+file),read(stack,"src/"+file));
}
assert.ok(read(root,"scripts/projects.mjs").replaceAll('"../src/','"./')===read(stack,"src/projects.mjs"),"Different CLI entry points");
assert.ok(read(root,"docs/cli-mcp.md")===read(stack,"src/cli-mcp.md"),"Different command references");
console.log(app.name,app.version,app.provides.tools.length,"tools match the registry package and index.");
