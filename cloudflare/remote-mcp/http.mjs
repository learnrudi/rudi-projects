import {createRemoteJWKSet,jwtVerify} from "jose";
import {observed} from "../diagnostics.mjs";
import {respond} from "./server.mjs";

let keys;
export async function identity(request,{MCP_AUD,ACCESS_ISSUER}){
  const assertion=request.headers.get("Cf-Access-Jwt-Assertion");
  if(!assertion||!MCP_AUD||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(ACCESS_ISSUER))return;
  if(keys?.issuer!==ACCESS_ISSUER)keys={issuer:ACCESS_ISSUER,
    resolve:createRemoteJWKSet(new URL("/cdn-cgi/access/certs",ACCESS_ISSUER))};
  const {payload}=await jwtVerify(assertion,keys.resolve,{issuer:ACCESS_ISSUER,audience:MCP_AUD,
    algorithms:["RS256"],requiredClaims:["exp","iat","sub","email"]});
  if(payload.type!=="app"||typeof payload.sub!=="string"||!payload.sub||
    typeof payload.email!=="string"||!payload.email)return;
  return {email:payload.email.toLowerCase(),sub:payload.sub};
}

export function reply(status,extra={}){
  return new Response(null,{status,headers:{"Cache-Control":"private, no-store",...extra}});
}

export function endpoint(host,authorize,serve){
  return {fetch:observed("read-mcp",async(request,env,ctx,report)=>{
    const url=new URL(request.url);
    if(url.href!=="https://"+host+"/mcp")return reply(404);
    const origin=request.headers.get("Origin");
    if(origin!==null&&![url.origin,"https://claude.ai","https://chatgpt.com"].includes(origin))return reply(403);
    const user=await identity(request,env).catch(()=>null);
    if(!user)return reply(401);
    if(!authorize(env,user))return reply(403);
    if(request.method!=="POST")return reply(405,{Allow:"POST"});
    if(Number(request.headers.get("Content-Length"))>32768)return reply(413);
    const result=await serve(env,user,source=>respond(request,source,report));
    const headers=new Headers(result.headers);
    headers.set("Cache-Control","private, no-store");
    headers.set("X-Content-Type-Options","nosniff");
    headers.delete("Access-Control-Allow-Origin");
    return new Response(result.body,{status:result.status,headers});
  },()=>reply(503))};
}
