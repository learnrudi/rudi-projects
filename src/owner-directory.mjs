// Explicit online commands, separate from the local stdio MCP and report-only
// mode. No token discovery, persistent cache, configurable URL or redirects.
import {createInterface} from "node:readline";
import {readFileSync} from "node:fs";

const url="https://workspace-mcp.learnrudi.com/mcp";
export const directoryHelp=[
  "rudi-workspace directory list|target|assign [JSON] --owner [--bridge]",
  "list accepts query, offset and limit (1–25). target accepts an initiative id.",
  "assign requires id, revision, requestId, profileId and member with exact name, type and local role.",
  "AI members need a human supervisor on the destination. Set preview to true to check first.",
  "Use an authorized RUDI_WORKSPACE_OWNER_TOKEN or --bridge with the native Owner MCP host."
].join("\n");
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const fields=(value,keys)=>value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).every(k=>keys.includes(k));
const text=(value,n)=>typeof value==="string"&&!!value.trim()&&value.length<=n;
function toolFor(command,data){
  if(command==="list"&&fields(data,["query","limit","offset"])&&
    (data.query===undefined||typeof data.query==="string"&&data.query.length<=100)&&
    Number.isInteger(data.limit??1)&&(data.limit??1)>=1&&(data.limit??1)<=25&&
    Number.isInteger(data.offset??0)&&(data.offset??0)>=0&&(data.offset??0)<=1000000)return "directory_list";
  if(command==="target"&&fields(data,["id"])&&uuid(data.id))return "initiatives_read";
  if(command==="assign"&&fields(data,["id","revision","requestId","profileId","member","preview"])){
    const m=data.member;
    if(uuid(data.id)&&uuid(data.profileId)&&text(data.revision,100)&&
      typeof data.requestId==="string"&&/^[a-zA-Z0-9_-]{8,80}$/.test(data.requestId)&&
      (data.preview===undefined||typeof data.preview==="boolean")&&
      fields(m,["name","type","role","supervisor"])&&text(m.name,100)&&text(m.role,120)&&
      (m.type==="agent"?text(m.supervisor,100):m.type==="human"&&!Object.hasOwn(m,"supervisor")))
      return "teams_member_save";
  }
  throw Error(directoryHelp);
}

export async function directoryCommand(command,data,call){
  const name=toolFor(command,data);
  const organization="rudi";
  const scope=await call("workspace_switch",{organization});
  if(scope?.organization!==organization||scope.synthetic!==false||scope.readOnly!==false||
    !scope.writes?.includes("teams_member_save"))throw Error("Verify the writable RUDI owner connection.");
  const reply=await call(name,{organization,...data});
  if(!reply||reply.organization!==organization||reply.error||
    (name==="directory_list"?!Array.isArray(reply.items):reply.id!==data.id||!reply.revision)||
    (command==="assign"&&(data.preview?reply.preview!==true:!reply.appliedRevision)))
    throw Error("Unconfirmed owner response. Check the current Team and revision. Keep the same requestId on retry.");
  return reply;
}

async function send(name,args){
  const token=process.env.RUDI_WORKSPACE_OWNER_TOKEN;
  if(!token)throw Error("Use an authenticated Owner MCP host with --bridge or provide a short-lived owner token.");
  const id=crypto.randomUUID();
  const response=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(30000),
    headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json, text/event-stream"},
    body:JSON.stringify({jsonrpc:"2.0",id,method:"tools/call",params:{name,arguments:args}})})
    .catch(()=>null);
  if(!response?.ok)throw Error("Owner MCP unavailable. Check sign-in and read back before retrying.");
  const content=await response.text();
  try{
    const frames=response.headers.get("content-type")?.startsWith("text/event-stream")?
      content.split(/\r?\n/).filter(s=>s.startsWith("data:")).map(s=>s.slice(5)):[content];
    const message=frames.map(s=>JSON.parse(s)).find(m=>m.id===id);
    if(!message?.result?.isError)return message?.result?.structuredContent;
  }catch{throw Error("Invalid Owner MCP response. Check the current Team before retrying.")}
}

// One foreground host may broker the exact calls over private pipes with its
// existing OAuth connection. Replies are data only and never select a tool.
export async function runDirectory(argv){
  const bridge=argv.at(-1)==="--bridge";
  if(bridge)argv.pop();
  if(argv.pop()!=="--owner"||argv.length<1||argv.length>2||argv.some(s=>s.startsWith("--")))
    throw Error(directoryHelp);
  let data;
  try{data=JSON.parse(argv[1]??(bridge||process.stdin.isTTY?"{}":readFileSync(0,"utf8")||"{}"))}
  catch{throw Error("Supply a JSON object.")}
  if(!bridge)return directoryCommand(argv[0],data,send);
  const lines=createInterface({input:process.stdin,terminal:false});
  const source=lines[Symbol.asyncIterator]();
  try{
    return await directoryCommand(argv[0],data,async(name,args)=>{
      const id=crypto.randomUUID();
      console.log(JSON.stringify({id,name,arguments:args}));
      const {value}=await source.next();
      let reply;
      try{reply=JSON.parse(value)}catch{throw Error("Missing owner host reply.")}
      if(reply.id!==id)throw Error("Unexpected owner host reply.");
      return reply.result;
    });
  }finally{lines.close();process.stdin.pause()}
}
