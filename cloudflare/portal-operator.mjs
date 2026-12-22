import {readFileSync} from "node:fs";
import {primaryCheckout} from "./portal-home.mjs";
import {connect} from "./account.mjs";
import {portfolioRelease} from "./portfolio-release.mjs";
import {portalProject} from "./portal-project.mjs";

try{
  const mode=process.argv[2];
  const portfolio=["--plan-portfolio","--publish-portfolio"].includes(mode);
  if(!process.env.PROJECTS_ACCESS_TOKEN||!portfolio&&!["--plan-portal-project","--add-portal-project"].includes(mode))
    throw Error("Use the configured Projects operator");
  const operator=connect();
  const primary=primaryCheckout();
  const {journal,exclusive,registeredClients}=await import(new URL("cloudflare/journal.mjs",primary));
  const {verifyPilot}=await import(new URL("cloudflare/verify.mjs",primary));
  const {access}=await verifyPilot(operator);
  const input=JSON.parse(readFileSync(0,"utf8"));
  if(!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(input.client)||input.client==="rudi")
    throw Error("Choose an existing client portal");
  const apply=mode==="--add-portal-project"||mode==="--publish-portfolio";
  const options={operator,store:journal(input.client),issuer:access.issuer,input,apply};
  const run=()=>portfolio?portfolioRelease({...options,clients:registeredClients()}):portalProject(options);
  const result=apply?await exclusive(".publish",()=>exclusive(input.client,run)):await run();
  console.log(JSON.stringify(result));
}catch(error){
  console.error("Portal operator paused.",error instanceof SyntaxError?"Invalid input":error.message);
  process.exitCode=1;
}
