import {operatorRequest} from "./operator-request.mjs";
import {execFileSync} from "node:child_process";
import {mkdirSync,existsSync,readFileSync,writeFileSync,renameSync} from "node:fs";
import {checksum} from "./storage.mjs";

export const pilot=Object.freeze({
  client:"rudi",zone:"learnrudi.com",host:"rudi-projects.learnrudi.com",slug:"building-rudi-projects",
  worker:"rudi-projects",database:"rudi-projects-db",bucket:"rudi-projects-files"
});

function wrangler(...args){
  const env={...process.env,WRANGLER_SEND_METRICS:"false"};
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CLOUDFLARE_API_KEY;
  delete env.CLOUDFLARE_EMAIL;
  delete env.PROJECTS_ACCESS_TOKEN;
  delete env.OP_SERVICE_ACCOUNT_TOKEN;
  try{
    return JSON.parse(execFileSync("wrangler",[...args,"--json"],{env,stdio:["ignore","pipe","ignore"]}));
  }catch{throw Error("Sign in to Wrangler with the approved RUDI account.")}
}

export function checkAccessRequest(path,method,service){
  if(service&&path.startsWith("/access/")&&method!=="GET")
    throw Error("Access changes require the interactive Projects provisioner");
}

export function connect(){
  const service=process.env.RUDI_RELEASE_SERVICE==="rudi-projects";
  if(service&&(!process.env.PROJECTS_ACCESS_TOKEN||process.env.OP_SERVICE_ACCOUNT_TOKEN))
    throw Error("Unexpected release credential environment");
  const accessToken=process.env.PROJECTS_ACCESS_TOKEN;
  delete process.env.PROJECTS_ACCESS_TOKEN;
  const user=wrangler("whoami");
  const accounts=user.accounts?.filter(a=>a.name==="RUDI")??[];
  if(accounts.length!==1||!accounts[0].id||!user.loggedIn||!user.email?.includes("@"))throw Error("RUDI identity not verified");
  const account=accounts[0].id;
  const access=wrangler("auth","token");
  const token=access.token??access.oauth_token;
  if(!token)throw Error("Use a signed-in Wrangler OAuth session");
  const base="https://api.cloudflare.com/client/v4";
  async function api(path,{method="GET",body,binary=false}={}){
    checkAccessRequest(path,method,service);
    const json=body!==undefined&&!(body instanceof Uint8Array)&&!(body instanceof FormData);
    const endpoint=path.startsWith("/zones")?path:"/accounts/"+account+path;
    const credential=path.startsWith("/access/")&&accessToken||token;
    const headers={Authorization:"Bearer "+credential};
    if(json)headers["Content-Type"]="application/json";
    const response=await operatorRequest(base+endpoint,{headers,method,body:json?JSON.stringify(body):body,
      redirect:"error"});
    if(binary&&response.ok)return new Uint8Array(await response.arrayBuffer());
    const value=await response.json().catch(()=>null);
    if(!response.ok||!value?.success){
      const codes=value?.errors?.map(e=>e.code).join(",")??"unknown";
      const error=Error(method+" "+path.split("?")[0]+" failed (HTTP "+response.status+", code "+codes+")");
      error.status=response.status;
      throw error;
    }
    if(value.result_info?.total_pages>1||value.result_info?.is_truncated)
      throw Error("Cannot verify a partial resource listing");
    return value.result;
  }
  return {api,account,email:user.email.toLowerCase()};
}

// Checkpoints contain provider resource IDs, never login credentials or plan data.
export async function checkpoint({account,email},write){
  const directory=new URL("../private/",import.meta.url);
  const file=new URL("cloudflare-rudi.local.json",directory);
  const temp=new URL("cloudflare-rudi.tmp",directory);
  const key=await checksum(new TextEncoder().encode(JSON.stringify([pilot,account,email])));
  const state=existsSync(file)?JSON.parse(readFileSync(file,"utf8")):{key};
  if(state.key!==key)throw Error("The original RUDI account, owner and pilot must match");
  function save(changes){
    if(!write)throw Error("Read-only plan");
    Object.assign(state,changes);
    mkdirSync(directory,{recursive:true,mode:0o700});
    writeFileSync(temp,JSON.stringify(state,null,2),{mode:0o600,flag:"wx"});
    renameSync(temp,file);
  }
  return {state,save};
}
