import {destinations} from "./remote-mcp/destinations.mjs";
import {operationRequest} from "./operation-store.mjs";
import {createPlan} from "../src/plan.mjs";

// A dedicated Access application and one native organization per Worker.
// Never route from form fields, aliases, portal registrations or a default DB.
function enrolled(env,origin){
  if(env.CUSTOMER_OPERATIONS!=="v1"||origin!=="https://"+env.HOST||
    !/^ops-[a-z0-9][a-z0-9-]*\.learnrudi\.com$/.test(env.HOST)||
    typeof env.OPERATIONS_AUD!=="string"||!env.OPERATIONS_AUD.trim())return false;
  let routes;
  try{routes=JSON.parse(env.MCP_WORKSPACES)}catch{return false}
  if(!Array.isArray(routes)||routes.length!==1||routes[0]?.origin!==origin)return false;
  const {binding}=routes[0];
  const allowed=["CUSTOMER_OPERATIONS","HOST","ACCESS_ISSUER","OPERATIONS_AUD","MCP_WORKSPACES",binding+"_DB",binding+"_FILES"];
  return Object.keys(env).every(key=>allowed.includes(key));
}

export async function operationBrowser(request,env,{identify,reply,page,workflow}){
  const {origin,pathname,search}=new URL(request.url);
  const route=/^\/workspace\/plans\/(w-[a-f0-9]{64})(\/workflows)?$/.exec(pathname);
  if(!route||search||!enrolled(env,origin))return reply(404);
  const [,slug,post]=route;
  if(request.method!==(post?"POST":"GET"))return reply(405);
  if(post&&(request.headers.get("Origin")!==origin||request.headers.get("Content-Type")!=="application/json"))
    return reply(403);
  const user=await identify(request,env,env.OPERATIONS_AUD).catch(()=>null);
  if(!user)return reply(401);
  const [selected]=await destinations(env,user);
  const denied=()=>reply(403,"This Operation is unavailable for the current account.");
  if(!selected)return denied();
  return selected.run(async(target,owner)=>{
    if(post)return workflow(request,target,owner,slug,true);
    const context=await operationRequest(target,owner,"operations_context",{},slug);
    if(context.error)return denied();
    // The editor needs only a name and an assignee picker. No plan document,
    // Library, directory, permissions, private instructions or run history.
    const plan=createPlan(context.name,new Date().toISOString().slice(0,7),"role");
    plan.team=context.team.map(({name,type})=>({name,type}));
    return page(plan,{role:"viewer",revision:context.revision},{tabs:["overview"],first:"overview"},
      ' data-operation-owner="true"');
  });
}
