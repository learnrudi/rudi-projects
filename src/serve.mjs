import {readFileSync,lstatSync} from "node:fs";
import {join} from "node:path";
import {createServer} from "node:http";
import {randomUUID} from "node:crypto";
import {encodePlan} from "./plan.mjs";
import {page} from "./shell.mjs";
import {PrerequisiteError} from "./folder-identity.mjs";

// One unguessable loopback URL per plan. No filesystem paths from HTTP.
// Outside an explicitly selected portfolio, another project gets a URL only when someone follows
// a link saved in a plan already shown here and the linked task can be read at that moment.
function campaignFiles({materials,workbook}){
  const files=new Map();
  function attach(key,file){
    try{
      const stat=lstatSync(file);
      if(!stat.isFile()||stat.size>16000000)throw Error("Invalid campaign material");
      files.set(key,readFileSync(file));
    }catch(err){if(err.code!=="ENOENT")throw err}
  }
  if(materials)for(const name of ["Prospects.html","Sequence.html","Campaign.md"])attach(name,join(materials,name));
  if(workbook){
    if(!workbook.endsWith(".xlsx"))throw Error("Expected an Excel workbook.");
    attach("Workbook.xlsx",workbook);
  }
  return files;
}
function materialResponse(res,name,bytes,nav){
  res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'");
  if(name==="Workbook.xlsx"){
    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",'attachment; filename="Workbook.xlsx"');
    return res.end(bytes);
  }
  if(name==="Campaign.md"){
    res.setHeader("Content-Type","text/plain; charset=utf-8");
    return res.end(bytes);
  }
  res.setHeader("Content-Type","text/html; charset=utf-8");
  res.end(bytes.toString().replace(/<nav[^>]*>[\s\S]*?<\/nav>/,()=>nav));
}
const foreign=(req,host)=>req.headers.origin!=="http://"+host||req.headers["content-type"]!=="application/json";
async function readJSON(req){
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size>4100000)return;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
// The picker reads only what this session's workspace can read. Saving stays with the plan route.
const prerequisiteRoutes={
  "/prerequisites":{GET:"reads"},
  "/prerequisites/projects":{GET:"other-projects",POST:"choices"},
  "/prerequisites/check":{POST:"check"}
};
const sourceLink=/^\/source\/([0-9a-f-]{36})\/([a-z0-9-]{1,64})\/([a-zA-Z0-9_-]{1,80})$/;
export function serve(run,first,ready=console.log,options={}){
  const shown=new Map();
  function show(id,options,linked){
    for(const plan of shown.values())if(plan.id===id)return plan;
    function current(){
      try{return run("read",{id})}catch(error){if(error.code!=="ENOENT")throw error}
    }
    const files=current()?.plan.type==="campaign"?campaignFiles(options):new Map();
    const path="/plan/"+randomUUID();
    const links=[...files.keys()].map(name=>'<a href="'+path+'/'+name+'">'+name.split('.')[0]+'</a>').join("");
    const nav='<nav class="camp"><a href="'+path+'">← Shared campaign</a>'+links+'</nav>';
    const template=page().replace('<body>',()=>'<body data-materials="'+[...files.keys()].join(",")+'">');
    const plan={id,path,current,files,nav,template,linked};
    shown.set(path,plan);
    return plan;
  }
  const start=options.portfolio?"/portfolio/"+randomUUID():show(first,options,false).path;
  const portfolio=options.portfolio?.(start,id=>show(id,{},true).path);
  const server=createServer(async(req,res)=>{
    const host="127.0.0.1:"+server.address().port;
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Frame-Options","DENY");
    res.setHeader("X-Content-Type-Options","nosniff");
    const fail=code=>{res.writeHead(code);res.end()};
    if(req.headers.host!==host)return fail(404);
    if(portfolio&&req.url===start){
      if(req.method!=="GET")return fail(405);
      try{return portfolio(req,res)}catch{return fail(409)}
    }
    const plan=shown.get(/^\/plan\/[0-9a-f-]{36}(?=\/|$)/.exec(req.url)?.[0]);
    if(!plan)return fail(404);
    const {id,path,current,files,nav,template,linked}=plan;
    // The same words for every reason. A missing source must not look like a new, empty plan.
    function unavailable(){
      res.writeHead(404,{"Content-Type":"text/plain; charset=utf-8"});
      res.end("Unavailable");
    }
    if(req.url.startsWith(path+"/source/")){
      if(req.method!=="GET")return fail(405);
      const [,workspace,project,task]=sourceLink.exec(req.url.slice(path.length))??[];
      try{
        if(!task||!run("linked",{id,ref:{workspace,project,task}}))return unavailable();
        res.writeHead(303,{Location:show(project,{},true).path+"#task-"+task});
        return res.end();
      }catch{return unavailable()}
    }
    if(req.url===path+"/task-manager"){
      if(req.method!=="GET")return fail(405);
      try{
        const report=run("report",{id});
        res.setHeader("Content-Type","application/json");
        return res.end(JSON.stringify(report));
      }catch{return fail(409)}
    }
    const route=req.url.startsWith(path+"/")&&prerequisiteRoutes[req.url.slice(path.length)];
    if(route){
      const action=Object.hasOwn(route,req.method)&&route[req.method];
      if(!action)return fail(405);
      res.setHeader("Content-Type","application/json");
      try{
        if(req.method==="POST"&&foreign(req,host))return fail(403);
        const input=req.method==="POST"?await readJSON(req):{};
        if(!input)return fail(413);
        const {project,revision,plan,undo}=input;
        return res.end(JSON.stringify(run(action,{id,project,revision,plan,undo})));
      }catch(error){
        // Filesystem errors can carry private paths.
        res.statusCode=409;
        return res.end(JSON.stringify({error:error instanceof PrerequisiteError?error.message:"Other projects can't be read right now. Try again."}));
      }
    }
    if(req.method==="GET"&&req.url.startsWith(path+"/")){
      const key=req.url.slice(path.length+1);
      return files.has(key)?materialResponse(res,key,files.get(key),nav):fail(404);
    }
    if(req.url!==path)return fail(404);
    try{
      if(req.method==="GET"){
        const saved=current();
        if(!saved&&linked)return unavailable();
        res.setHeader("Content-Type","text/html; charset=utf-8");
        res.end(saved?template.replace('id="baseline">null',()=> 'id="baseline">'+encodePlan(saved.plan,saved.revision)):template);
        return;
      }
      if(req.method!=="POST"||foreign(req,host))return fail(403);
      const input=await readJSON(req);
      if(!input)return fail(413);
      const {revision,plan}=input;
      if(revision===null&&linked)return fail(409);
      const saved=run(revision===null?"initialize":"replace",{id,revision,plan,supportsTaskLinks:input.supportsTaskLinks===true,supportsConnections:input.supportsConnections===true,supportsTaskSources:input.supportsTaskSources===true,supportsTaskPlanning:input.supportsTaskPlanning===true});
      res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({revision:saved.revision}));
    }catch{req.method==="GET"&&linked?unavailable():fail(409)}
  });
  server.listen(0,"127.0.0.1",()=>ready("http://127.0.0.1:"+server.address().port+start));
  return server;
}
