import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const join=names=>names.map(read).join("\n");
export function workspacePage(name){
  const wordmark=Buffer.from(read("../assets/rudi-wordmark.svg")).toString("base64");
  return read(name).replace("WORDMARK",wordmark).replace("<style>",()=>"<style>\n"+read("../src/controls.css"))
    .replace("</style>",()=>"\n"+read("../src/select.css")+"</style>");
}

// Both hosts ship the same dashboard, account menu, tables and responsive styles.
// The reviewed owner can edit a private card. Base invites and switching stay separate.
export function workspaceAssets({reviewed=false}={}){
  const common=join(["workspace-controls.mjs","../src/team-table.mjs","dashboard.mjs","dashboard-overview.mjs",
    "dashboard-portfolio.mjs","dashboard-retirement.mjs","dashboard-settings.mjs","portal-portfolio.mjs"]);
  const script=reviewed?join(["../src/same-origin-post.mjs","dashboard-people.mjs","portal-team.mjs","portal-person-panel.mjs","access-layout.mjs","portal-access-panel.mjs"])+"\n"+common+"\n"+read("portal-dashboard.mjs"):
    read("../src/same-origin-post.mjs")+'\nconst PUBLIC_GALLERY=location.pathname==="/workspace/save/demo"?"https://demo.workspace.learnrudi.com":"https://rudi-projects-demo.pages.dev";\n'+common+"\n"+
    read("onboarding.mjs").replace(/^export /gm,"")+"\n"+
    join(["dashboard-people.mjs","dashboard-onboarding.mjs","dashboard-clients.mjs","dashboard-directory.mjs","dashboard-roster.mjs","dashboard-team-settings.mjs","workspace-switcher.mjs","share-panel.mjs","dashboard-progress.mjs","dashboard-activity.mjs","workspace-page.mjs"]);
  if(/<\/script/i.test(script))throw Error("Unsafe workspace script");
  const hash=createHash("sha256").update(script).digest("base64");
  const styles=join(["../src/team-table.css","dashboard.css","dashboard-overview.css","dashboard-portfolio.css","dashboard-people.css","dashboard-clients.css","workspace-switcher.css",...(reviewed?["portal-dashboard.css","access-layout.css","portal-team.css","portal-portfolio.css"]:["dashboard-directory.css","dashboard-team-settings.css","portal-portfolio.css"])]);
  const html=workspacePage("workspace-page.html").replace("DASHBOARD_CSS",()=>styles).replace("PORTAL_SCRIPT",()=>script);
  if(!reviewed)return {html,hash};
  const csp="default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-"+hash+
    "'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  return {html:html.replace("<main>",'<script type="application/json" id="workspaceData">~WORKSPACE_DATA~</script><main>'),csp};
}
