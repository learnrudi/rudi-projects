// Isolated Worker tests only. The keys, D1 and R2 live for one test process.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {fileHost} from "./library-shares.mjs";
import {workerBundle} from "./bundle.mjs";

export const host="rudi-projects.learnrudi.com";
export const origin="https://"+host;
// Fixtures with intentionally independent Teams choose distinct identities
// explicitly, like a user reviewing same-name matches in the import screen.
export const separateTeam=plan=>plan.team.map(m=>({name:m.name,profileId:null}));
export const owner="owner@example.org";
const issuer="https://example.cloudflareaccess.com";

// A hosted page lists small files by digest. Hash the original contents here, so a comparison
// still proves that every file is the one that was saved.
export const listed=({library,...plan})=>library?{...plan,library:{...library,items:library.items.map(({data,...item})=>
  data===undefined?item:{...item,digest:createHash("sha256").update(Buffer.from(data,"base64")).digest("hex")})}}:plan;

export async function fixture(github,{manager=false,shared,mail=false,alternate,customer}={}){
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256",use:"sig"};
  const options={
    modules:true,script:await workerBundle(),compatibilityDate:"2026-08-01",
    d1Databases:["DB"],r2Buckets:["FILES"],
    ...(mail?{email:{send_email:[{name:"PROJECT_INVITES",allowed_sender_addresses:["projects@example.org"],
      ...(Array.isArray(mail)?{allowed_destination_addresses:mail}:{})}]}}:{}),
    bindings:customer?{PROJECT_ROLES:"v1",HOST:customer+".learnrudi.com",CLIENT:customer,
      ACCESS_ISSUER:issuer,ACCESS_AUD:"pilot"}:{...(mail?{INVITE_FROM:"projects@example.org"}:{}),...(shared?{SHARED_AUD:shared}:{}),TASK_MANAGER:manager?"1":"0",HOST:host,CLIENT:"rudi",ACCESS_ISSUER:issuer,ACCESS_AUD:"pilot",
      ...(alternate?{WEB_OWNER_ALTERNATE:alternate}:{}),WORKSPACE_AUD:"online",WORKSPACE_OWNER:owner,WORKSPACE_DOMAIN:"example.org"},
    outboundService(request){
      if(github&&(request.url.startsWith("https://raw.githubusercontent.com/")||
        request.url.startsWith("https://api.github.com/repositories/1502514107")))
        return Response.json(github(request.url));
      if(request.url!==issuer+"/cdn-cgi/access/certs")throw Error("Unexpected remote request");
      return Response.json({keys:[jwk]});
    }
  };
  const mf=new Miniflare(convertV4MiniflareOptions(options));
  async function changeOwner(email){
    const bindings={...options.bindings,WORKSPACE_OWNER:email};
    await mf.setOptions(convertV4MiniflareOptions({...options,bindings}));
    return mf.getD1Database("DB");
  }
  const db=await mf.getD1Database("DB");
  for(const file of customer?["schema"]:["schema","workspace","activity","profile",...(manager?["manager","directory"]:[])]){
    const sql=readFileSync(new URL(file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  async function send(path,email=owner,body,from=origin,aud="online",upload,accept,site=origin){
    const token=email?await new SignJWT({sub:email,type:"app",iss:issuer,aud:[aud],email})
      .setIssuedAt().setExpirationTime("10m").setProtectedHeader({kid:"test",alg:"RS256"}).sign(privateKey):"";
    const headers={"Cf-Access-Jwt-Assertion":token};
    if(accept)headers.Accept=accept;
    if(upload)return mf.dispatchFetch(site+path,{method:"POST",headers:{...headers,Origin:from,
      "Content-Type":"application/octet-stream","X-File-SHA256":upload.digest,"X-Plan-Revision":upload.revision},body});
    if(body===undefined)return mf.dispatchFetch(site+path,{headers,redirect:"manual"});
    return mf.dispatchFetch(site+path,{method:"POST",headers:{...headers,Origin:from,"Content-Type":"application/json"},
      body:JSON.stringify(body)});
  }
  const publicOrigin="https://"+fileHost;
  function visit(path,body,from=publicOrigin){
    return mf.dispatchFetch(publicOrigin+path,body===undefined?{}:{method:"POST",
      headers:{Origin:from,"Content-Type":"application/json"},body:JSON.stringify(body)});
  }
  return {db,send,visit,changeOwner,tick:async cron=>(await mf.getWorker()).scheduled({cron}),dispose:()=>mf.dispose(),bucket:await mf.getR2Bucket("FILES")};
}
