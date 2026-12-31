import {createServer} from "node:http";
import {fileURLToPath,pathToFileURL} from "node:url";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {workerBundle} from "./bundle.mjs";
import {sampleOrigin,sampleOwner} from "./sandbox.mjs";
import {seedVersions} from "./versions-example.mjs";
import {schema,seed} from "./stage-data.mjs";

const issuer="https://local.cloudflareaccess.com";
const audience="local-example";
export async function simulator(directory,extra={},versions=false){
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"sample",alg:"RS256",use:"sig"};
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,script:await workerBundle(),compatibilityDate:"2026-08-01",
    d1Databases:["STAGE_DB"],r2Buckets:["STAGE_FILES"],
    ...(directory?{d1Persist:directory+"/d1",r2Persist:directory+"/r2"}:{}),
    bindings:{STAGE_OWNER:sampleOwner,STAGE_AUD:audience,STAGE_ISSUER:issuer,STAGE_BUILD:"local",...extra},
    outboundService(request){
      if(request.url!==issuer+"/cdn-cgi/access/certs")throw Error("Only simulated Access is available.");
      return Response.json({keys:[jwk]});
    }
  }));
  try{
    const db=await mf.getD1Database("STAGE_DB");
    for(const statement of schema())await db.prepare(statement).run();
    await seed((sql,args)=>db.prepare(sql).bind(...args).run());
    if(versions&&!directory)await seedVersions(db);
    const token=(email=sampleOwner,aud=audience)=>new SignJWT({email,sub:email,type:"app",iss:issuer,aud:[aud]})
      .setIssuedAt().setExpirationTime("2m").setProtectedHeader({kid:"sample",alg:"RS256"}).sign(privateKey);
    return {mf,token,db};
  }catch(error){await mf.dispose();throw error}
}

async function relay({mf,token},req,res){
  const {headers,method,url}=req;
  const {port}=req.socket.address();
  if(!["localhost:"+port,"127.0.0.1:"+port].includes(headers.host)||!/^\/(?![\/\\])/.test(url)||
    !["GET","POST"].includes(method)||!["same-origin","none",undefined].includes(headers["sec-fetch-site"])||
    (method==="POST"||headers.origin)&&headers.origin!=="http://"+headers.host)return res.writeHead(403).end();
  const safe={"Cf-Access-Jwt-Assertion":await token(),"accept-encoding":"identity"};
  for(const key of ["content-type","accept","x-file-sha256","x-plan-revision"])if(headers[key])safe[key]=headers[key];
  let body;
  if(method==="POST"){
    const bytes=Number(headers["content-length"]);
    if(!Number.isSafeInteger(bytes)||bytes<=0||bytes>25_000_000)return res.writeHead(413).end();
    safe.origin=sampleOrigin;
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    body=Buffer.concat(chunks);
  }
  const response=await mf.dispatchFetch(sampleOrigin+url,{redirect:"manual",method,headers:safe,body});
  const outgoing=Object.fromEntries(response.headers);
  for(const key of ["content-length","content-encoding","transfer-encoding","connection"])delete outgoing[key];
  res.writeHead(response.status,outgoing);
  res.end(Buffer.from(await response.arrayBuffer()));
}

export async function localServer(port=0,directory,versions=false){
  const worker=await simulator(directory,{},versions);
  const http=createServer((req,res)=>relay(worker,req,res).catch(()=>{res.statusCode=500;res.end()}));
  http.once("close",()=>worker.mf.dispose());
  await new Promise((resolve,reject)=>http.once("error",reject).listen(port,"127.0.0.1",resolve))
    .catch(async error=>{await worker.mf.dispose();throw error});
  return http;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const port=Number(process.env.PORT??8787);
  const versions=process.argv.includes("--versions");
  const directory=versions?undefined:fileURLToPath(new URL("../.wrangler/workspace",import.meta.url));
  const http=await localServer(port,directory,versions);
  console.log("Local sample workspace at http://localhost:"+http.address().port);
  for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>http.close());
}
