import {createServer} from "node:http";
import {execFile} from "node:child_process";
import {fileURLToPath} from "node:url";
import {mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {activeClient} from "./client-folders.mjs";
import {launch} from "./launch.mjs";
import {journal} from "./journal.mjs";
import {registeredTarget} from "./request.mjs";
import {organizationResources} from "./onboarding.mjs";
import {verifyPilot} from "./verify.mjs";

const read=(path,format="utf8")=>readFileSync(new URL(path,import.meta.url),format);
function panel(){
  const css=read("../scripts/launch-preview.html").split("<style>")[1].split("</style>")[0];
  return read("panel.html").replace("__STYLE__",()=>css+"\n"+read("../src/select.css"))
    .replace("__WORDMARK__",()=>read("../assets/rudi-wordmark.svg","base64"));
}
const limit=5_000_000;
async function body(req){
  if(req.headers["content-type"]!=="application/json"||!(Number(req.headers["content-length"])<=limit))
    throw Error("Expected a JSON project under 5 MB");
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size>limit)throw Error("Project request too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export function localServer(operator,key,run=launch,onOpen=()=>{},store=journal,scope=activeClient()){
  const page=panel(),script=read("panel.mjs");
  let busy=false,finished=false;
  const server=createServer(async(req,res)=>{
    const host="127.0.0.1:"+server.address().port;
    function send(status,result,type="application/json"){
      res.writeHead(status,{"Content-Type":type+"; charset=utf-8","Cache-Control":"no-store",
        "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Cross-Origin-Resource-Policy":"same-origin",
        "Content-Security-Policy":"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"});
      res.end(typeof result==="string"?result:JSON.stringify(result));
    }
    if(req.headers.host!==host)return send(403,{});
    if(req.method==="GET"&&req.url==="/")return send(200,page,"text/html");
    if(req.method==="GET"&&req.url==="/onboarding.mjs")return send(200,read("onboarding.mjs"),"text/javascript");
    if(req.method==="GET"&&req.url==="/panel.mjs")return send(200,script,"text/javascript");
    if(req.headers["x-launch-session"]!==key||finished)return send(403,{message:"Reopen the launcher."});
    if(req.method==="GET"&&req.url==="/operator"){
      onOpen();
      return send(200,{email:operator.email,scope});
    }
    const lookup=/^\/resources\/([a-z0-9][a-z0-9-]{0,46}[a-z0-9])$/.exec(req.url);
    if(req.method==="GET"&&lookup){
      const client=lookup[1];
      if(scope&&scope!==client)return send(403,{message:"Select the organization open in this workspace."});
      try{
        const record=store(client).read();
        if(record===undefined)return send(200,{...organizationResources(client),registered:false});
        const {worker,database,bucket,host}=record?.portal?.target??registeredTarget(client,undefined,record?.resources);
        return send(200,{worker,database,bucket,registered:true,short:host===client+".learnrudi.com"});
      }catch{
        return send(400,{message:"Check the launch receipt and organization name (47 URL characters maximum for new workspaces)."});
      }
    }
    if(req.method!=="POST"||req.url!=="/launch"||req.headers.origin!=="http://"+host)return send(403,{});
    if(busy)return send(409,{message:"A launch is in progress."});
    busy=true;
    try{
      const input=await body(req);
      const result=await run(operator,input);
      finished=true;
      send(200,result);
      server.close();
    }catch(error){
      const message=error instanceof SyntaxError?"Invalid launch request.":error.message;
      console.error("Launch paused.",message);
      send(400,{message});
    }finally{busy=false}
  });
  return server;
}

// Only the operator's private, temporary start file contains the one-use browser session.
// The Cloudflare credential never reaches this file, the browser or the open command.
export async function serve(operator){
  await verifyPilot(operator);
  const key=crypto.randomUUID();
  const directory=new URL("../private/launch/",import.meta.url);
  mkdirSync(directory,{recursive:true,mode:0o700});
  const file=new URL("start-"+crypto.randomUUID()+".private.html",directory);
  const cleanup=()=>rmSync(file,{force:true});
  const server=localServer(operator,key,launch,cleanup);
  const timer=setTimeout(()=>server.close(),15*60*1000);
  server.once("close",()=>{clearTimeout(timer);cleanup()});
  server.listen(0,"127.0.0.1",()=>{
    const url="http://127.0.0.1:"+server.address().port+"/#"+key;
    writeFileSync(file,'<!doctype html><meta name="referrer" content="no-referrer"><script>location.replace('+JSON.stringify(url)+')</script>',
      {mode:0o600,flag:"wx"});
    console.log("Opening the local Projects launcher. This session lasts 15 minutes or one successful launch.");
    execFile("/usr/bin/open",[fileURLToPath(file)],{env:{HOME:process.env.HOME,PATH:"/usr/bin:/bin"}},error=>{
      if(error){console.error("Unable to open the Mac launcher.");server.close()}
    });
  });
}
