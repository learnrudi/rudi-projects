import {whileAvailable} from "./recovery-gate.mjs";

export const sampleOrigin="https://staging.workspace.learnrudi.com";
export const sampleOwner="owner@example.org";
export const isolated=env=>Object.keys(env).some(key=>key.startsWith("STAGE_"));
const actions=new Set(["identity","list","portfolioLibrary","profile","saveProfile","save","linkSelf","unlinkSelf",
  "configureUnits","createUnit","renameUnit","assignUnit","directoryAssign","directoryEdit",
  "directoryTitle","directoryChoice","setInitiativeStatus","reviewRetirement","retireInitiative"]);
export const sampleAction=name=>actions.has(name);

function allowed(path,method){
  if(method==="GET"&&["/","/workspace","/workspace/","/workspace/save","/workspace/portfolio","/workspace/codex-progress"].includes(path))return true;
  if(path==="/workspace/agent-activity"&&["GET","POST"].includes(method))return true;
  if(method==="POST"&&path==="/workspace/api")return true;
  const plan=/^\/workspace\/plans\/w-[0-9a-f]{64}(\/.*)?$/.exec(path);
  if(!plan)return false;
  if(!plan[1])return true;
  if(method==="GET"&&/^\/preview\/[1-3](?:\/draft\/[01]+(?:\/[0-9-]{3,480})?)?$/.test(plan[1]))return true;
  if(method==="GET"&&/^\/versions\/[1-9]\d{0,8}$/.test(plan[1]))return true;
  return method==="POST"?["/uploads","/workflows","/versions"].includes(plan[1]):/^\/(activity|files|permissions)(\/[\w-]+)?$/.test(plan[1]);
}

// Build a fresh environment. No mail, integrations, public delivery, automation or production bindings.
export async function sandbox(request,env,serve){
  const url=new URL(request.url);
  if(url.origin!==sampleOrigin||!allowed(url.pathname,request.method))return new Response(null,{status:404});
  if(Object.keys(env).some(key=>!key.startsWith("STAGE_"))||!env.STAGE_DB||!env.STAGE_FILES||
    !env.STAGE_OWNER||!env.STAGE_AUD||!env.STAGE_ISSUER||!(/^(local|[a-f0-9]{40})$/).test(env.STAGE_BUILD))
    return new Response(null,{status:503});
  const sample={sample:true,login:env.STAGE_OWNER,fallback:env.STAGE_FALLBACK,DB:env.STAGE_DB,FILES:env.STAGE_FILES,
    HOST:"rudi-projects.learnrudi.com",CLIENT:"rudi",TASK_MANAGER:"1",
    WORKSPACE_OWNER:sampleOwner,WORKSPACE_DOMAIN:"example.org",
    ACCESS_AUD:"unused",WORKSPACE_AUD:env.STAGE_AUD,ACCESS_ISSUER:env.STAGE_ISSUER};
  const response=await whileAvailable(sample,()=>serve(request,sample));
  if(!response.ok)return response;
  const headers=new Headers(response.headers);
  headers.set("X-Workspace-Build",env.STAGE_BUILD);
  if(!headers.get("Content-Type")?.startsWith("text/html"))return new Response(response.body,{headers,status:response.status});
  const label=env.STAGE_BUILD==="local"?"Local":"Staging";
  const html=(await response.text()).replace("<title>","<title>"+label+" · ")
    .replace(">Workspace</a>",">Workspace · "+label+"</a>");
  headers.delete("Content-Length");
  return new Response(html,{headers});
}
