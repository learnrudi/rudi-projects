import assert from "node:assert/strict";
import {Client,StreamableHTTPClientTransport} from "@modelcontextprotocol/client";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {bundleMcp} from "./remote-mcp/bundle.mjs";

export const issuer="https://fixture.cloudflareaccess.com";
export const owner="person@learnrudi.com",viewer="reader@learnrudi.com";
const json={"content-type":"application/json",accept:"application/json, text/event-stream"};
const body=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list",params:{}});
export async function fixture(t,entry="pilot",extra={},companions=[]){
  const hosted=entry==="hosted",real=entry==="owner";
  const url="https://"+(real?"workspace-mcp":hosted?"mcp.workspace":"workspace-mcp-staging")+".learnrudi.com/mcp";
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256",use:"sig"};
  const routes=JSON.parse(extra.MCP_WORKSPACES??"[]");
  const bindings=key=>[key,...(extra.MCP_OUTREACH?["OUTREACH_"+key]:[]),...(extra.MCP_PORTAL?["PORTAL_"+key]:[]),...routes.map(r=>r.binding+"_"+key)];
  const primary={
    modules:true,script:await bundleMcp(entry),compatibilityDate:"2026-08-01",
    ...(hosted||real?{d1Databases:bindings("DB"),r2Buckets:bindings("FILES")}:{}),
    bindings:{...extra,MCP_AUD:"remote",ACCESS_ISSUER:issuer,...(hosted?
      {CLIENT:"rudi",WORKSPACE_AUD:"web",WORKSPACE_OWNER:owner,WORKSPACE_DOMAIN:"learnrudi.com"}:{MCP_OWNER:owner,...(real?{MCP_SCOPE:"rudi-online-owner"}:{})})},
    outboundService(req){
      assert.equal(req.url,issuer+"/cdn-cgi/access/certs");
      return Response.json({keys:[jwk]});
    }
  };
  const workers=companions.map(worker=>({modules:true,compatibilityDate:primary.compatibilityDate,
    outboundService:primary.outboundService,...worker}));
  const mf=new Miniflare(convertV4MiniflareOptions(workers.length?{workers:[primary,...workers]}:primary));
  t.after(()=>mf.dispose());
  const token=(email=owner,changes={})=>new SignJWT({iss:issuer,sub:email===owner?"user":"alternate-user",aud:["remote"],email,type:"app",...changes})
    .setIssuedAt().setExpirationTime("5m").setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
  const send=(jwt,headers={},path="",post=body)=>mf.dispatchFetch(url+path,{method:"POST",
    headers:{...json,"Cf-Access-Jwt-Assertion":jwt,...headers},body:post});
  async function client(email,name="workspace-test"){
    const jwt=await token(email);
    const sdk=new Client({name,version:"1.0.0"});
    const transport=new StreamableHTTPClientTransport(new URL(url),{
      fetch:async (input,options)=>{
        const req=new Request(input,options);
        const headers=Object.fromEntries(req.headers);
        headers["cf-access-jwt-assertion"]=jwt;
        const res=await mf.dispatchFetch(req.url,{method:req.method,headers,
          body:req.body?await req.text():undefined});
        return new globalThis.Response(res.body,{status:res.status,headers:Object.fromEntries(res.headers)});
      }
    });
    await sdk.connect(transport);
    t.after(()=>sdk.close());
    const call=(name,args={})=>sdk.callTool({name,arguments:args});
    const read=async (name,args)=>{
      const r=await call(name,args);
      assert.ok(!r.isError,JSON.stringify(r.content));
      assert.deepEqual(r.structuredContent,JSON.parse(r.content[0].text));
      return r.structuredContent;
    };
    return {sdk,call,read};
  }
  return {mf,token,send,client};
}
