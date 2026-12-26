import {portfolioAssets} from "../cloudflare/portfolio-assets.mjs";
import {portfolioSchedules} from "../src/portfolio-data.mjs";

// Entry is explicit: serving one plan must never hand out other editor URLs.
export function localPortfolio(run,ids){
  if(ids.length<2||new Set(ids).size!==ids.length)throw Error("Choose at least two different project IDs.");
  for(const id of ids)run("read",{id});
  const {html,csp}=portfolioAssets();
  return (path,open)=>(req,res)=>{
    const records=[];
    for(const id of ids){
      const {workspace,plan}=run("source",{id});
      if(!plan)continue;
      const {name,sections,tasks}=plan;
      records.push({slug:id,path:open(id),workspace,project:id,name,sections,tasks});
    }
    if(!records.length)throw Error("No projects available.");
    const links={portfolio:path,local:true};
    const data=JSON.stringify({projects:portfolioSchedules(records),links}).replaceAll("<","\\u003c");
    const snapshot=req.headers.accept==="application/json";
    res.setHeader("Content-Type",snapshot?"application/json":"text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy",csp);
    res.end(snapshot?data:html.replace("~PORTFOLIO_DATA~",()=>data));
  };
}
