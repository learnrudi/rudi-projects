// Assemble the real workspace views with the public samples and a browser-only adapter.
import {readFileSync} from "node:fs";
import {workspacePage} from "../cloudflare/workspace-assets.mjs";
import {planReader} from "../src/shell.mjs";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");

export function demoWorkspace(plans,login){
  const css=["../src/team-table.css","../cloudflare/dashboard.css","../cloudflare/dashboard-overview.css",
    "../cloudflare/dashboard-portfolio.css","demo-dashboard.css","../cloudflare/portal-portfolio.css",
    "demo-spaces.css","demo-completion.css","demo-personal.css"].map(read).join("\n");
  const script=[read("../src/display.mjs"),planReader(),read("demo-plans.mjs"),
    read("../cloudflare/workspace-controls.mjs"),read("../src/team-table.mjs"),
    read("../cloudflare/dashboard.mjs"),read("../cloudflare/dashboard-overview.mjs"),
    read("../cloudflare/dashboard-portfolio.mjs"),read("../cloudflare/portal-portfolio.mjs"),read("demo-spaces.mjs"),
    read("demo-personal-data.mjs"),read("demo-personal-views.mjs"),read("demo-personal.mjs"),read("demo-dashboard.mjs")].join("\n");
  const samples=JSON.stringify(plans).replaceAll("<","\\u003c");
  const template=workspacePage("workspace-page.html");
  const start=template.indexOf('<details id="accountMenu"');
  const end=template.indexOf("<main>");
  if(start<0||end<start||/<\/script/i.test(script)||/<\/style/i.test(css))throw Error("Check the demo dashboard template.");
  const header='<div class="demoIdentity"><span>Demo</span>'+login+'</div></header>';
  const data='<script type="application/json" id="exampleData">'+samples+'</script>';
  return (template.slice(0,start)+header+data+template.slice(end))
    .replace("Private workspace ·","Overview ·")
    .replace("DASHBOARD_CSS",()=>css).replace("PORTAL_SCRIPT",()=>script);
}
