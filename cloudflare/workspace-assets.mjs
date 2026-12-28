import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const join=names=>names.map(read).join("\n");
export function workspacePage(name){
  const wordmark=Buffer.from(read("../assets/rudi-wordmark.svg")).toString("base64");
  return read(name).replace("WORDMARK",wordmark).replace("<style>",()=>"<style>\n"+read("../src/controls.css"));
}

// Both hosts ship the same dashboard, account menu, tables and responsive styles.
// Only the base app has a write API, workspace switcher and invitation flows.
export function workspaceAssets({reviewed=false}={}){
  const common=join(["workspace-controls.mjs","../src/team-table.mjs","dashboard.mjs","dashboard-overview.mjs",
    "dashboard-portfolio.mjs","dashboard-settings.mjs"]);
  const script=reviewed?common+"\n"+read("portal-dashboard.mjs"):
    read("../src/same-origin-post.mjs")+'\nconst PUBLIC_GALLERY="https://rudi-projects-demo.pages.dev";\n'+common+"\n"+
    join(["dashboard-clients.mjs","workspace-switcher.mjs","share-panel.mjs","workspace-page.mjs"]);
  if(/<\/script/i.test(script))throw Error("Unsafe workspace script");
  const hash=createHash("sha256").update(script).digest("base64");
  const styles=join(["../src/team-table.css","dashboard.css","dashboard-overview.css","dashboard-clients.css","workspace-switcher.css"]);
  const html=workspacePage("workspace-page.html").replace("DASHBOARD_CSS",()=>styles).replace("PORTAL_SCRIPT",()=>script);
  if(!reviewed)return {html,hash};
  const csp="default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+
    "'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  return {html:html.replace("<main>",'<script type="application/json" id="workspaceData">~WORKSPACE_DATA~</script><main>'),csp};
}
