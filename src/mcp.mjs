import {readFileSync} from "node:fs";
import {createInterface} from "node:readline";
import {planTypes,statuses,kinds,recordFields,stages,deliveryStates} from "./plan.mjs";
import {planHasPrerequisites} from "./prerequisites.mjs";

const {version}=JSON.parse(readFileSync(new URL("../manifest.json",import.meta.url),"utf8"));
const str={type:"string"};
const object=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false});
const member=object({name:str,type:{enum:["agent","human"],type:"string"},role:str,teamGroup:str,skills:str,context:str,
  permissions:str,supervisor:str,connectors:str},["name"]);
const task=object({id:str,name:str,group:str,parentId:str,assignee:str,lead:str,sources:str,review:{type:"string",enum:["","correct","error"]},completedOn:str,notes:str,status:{type:"string",enum:statuses},
  kind:{type:"string",enum:[...kinds.keys()]},start:str,end:str,needs:{type:"array",items:str}});
const brief={connections:object({connectors:str,sources:str}),name:str,month:str,endDate:str,objective:str,strategy:str,target:str,domain:str,
  capabilities:{type:"array",items:{type:"string",enum:["deliverables","outreach"]}}};
const page={id:str,query:str,recordId:str,offset:{type:"integer",minimum:0},limit:{type:"integer",minimum:1,maximum:50}};
function schemaFor(type){
  const props=Object.fromEntries(["id",...recordFields[type]].map(k=>[k,str]));
  if(type==="prospect")props.stage={type:"string",enum:stages};
  if(type==="deliverable")props.status={type:"string",enum:deliveryStates};
  return object(props);
}
const change={id:str,revision:str};
function tool(action,description,fields,required=["id"]){
  return {name:"projects_"+action,description,inputSchema:object(fields,required),
    annotations:{readOnlyHint:["connections","documents","list","read","report","inbox","prerequisites","analytics","pipeline","prospects","sequences","deliverables"].includes(action),destructiveHint:false,openWorldHint:false}};
}
export const tools=[
  tool("prospects","List contacts. Filter by query, wave, stage or recordId. Pages default to 10 records.",{...page,wave:str,stage:str}),
  tool("prospect","Add a prospect with name and company or patch by prospect.id. Priority is a string from 0 to 100.",{...change,prospect:schemaFor("prospect")},["id","revision","prospect"]),
  tool("sequences","List draft sequences by query, recordId or prospectId.",{...page,prospectId:str}),
  tool("sequence","Create or edit by sequence.id. Provide name and at least one message. Optional prospectId links a person. Never sends.",{...change,sequence:schemaFor("sequence")},["id","revision","sequence"]),
  tool("pipeline","Get stage counts and a page of contacts, optionally filtered by wave or stage.",{...page,stage:str,wave:str}),
  tool("move","Record a stage change for a prospect. No outreach. Optional nextAction and followUp (YYYY-MM-DD).",{...change,prospectId:str,stage:{type:"string",enum:stages},nextAction:str,followUp:str},["id","revision","prospectId","stage"]),
  tool("analytics","Get current counts from enabled outreach stages, deliverables and tasks.",{id:str}),
  tool("deliverables","List outputs by query, status or recordId.",{...page,status:str}),
  tool("deliverable","Create an enabled deliverable or patch by deliverable.id. Optional owner, due (YYYY-MM-DD), criteria, link, status, notes.",{...change,deliverable:schemaFor("deliverable")},["id","revision","deliverable"]),
  tool("connections","Read local initiative connector and data source labels. These do not establish provider access.",{id:str}),
  tool("documents","Page through local Library titles, types, placement and linked task IDs. Filter by taskId, recordId or query. No URLs or file contents.",{...page,taskId:str}),
  tool("document","Add an HTTPS Library link with title and url, or patch metadata by document.id. Use an existing folder or section. No provider calls or file uploads.",
    {...change,document:object({id:str,title:str,url:str,type:str,folder:str,section:str})},["id","revision","document"]),
  tool("task_document","Link or unlink an existing task and document in this initiative. Repeating the same operation is safe. Unlinking keeps the document.",
    {...change,taskId:str,documentId:str,operation:{type:"string",enum:["link","unlink"]}},["id","revision","taskId","documentId","operation"]),
  tool("list","List RUDI plan IDs and revisions in the configured directory.",{},[]),
  tool("read","Read the local brief, connection labels, team, tasks and revision. Use paginated tools for records.",{id:str}),
  tool("report","RUDI Task Manager. Check recorded project, campaign or operation progress, blockers, handoffs and human oversight once. Includes prerequisites in other projects. No edits or external checks.",{id:str}),
  tool("create","Create a plan with one Project Manager, Campaign Manager or Operations Manager according to type. Optional supervisor names a confirmed human and grants no access. Use a lowercase slug ID, YYYY-MM month and optional YYYY-MM-DD endDate. Operations (stored as role) continue indefinitely. Optional connections are labels only.",{id:str,type:{type:"string",enum:[...planTypes,"operation"]},supervisor:str,...brief},["id","type","name","month"]),
  tool("brief","Update the brief, dates, tools or connections with a current revision. Patch connectors or sources as labels. An empty string clears that field. No credentials.",{...change,...brief},["id","revision"]),
  tool("link","Save a private Overview link with title, url and optional description. Use link.id to patch, remove, or move to a zero-based position. No external access.",
    {...change,link:object({id:str,title:str,url:str,description:str}),operation:{type:"string",enum:["save","remove","move"]},
      position:{type:"integer",minimum:0}},["id","revision","link"]),
  tool("member","Add a human or AI teammate with optional teamGroup. Use previous to patch by name. Join skills and context with · surrounded by spaces. Preserve legacy connectors as notes. Supervisors must be human. No access granted.",{...change,member,previous:str},["id","revision","member"]),
  tool("section","Create an empty section by name or supply previous to rename it with its tasks.",{...change,name:str,previous:str},["id","revision","name"]),
  tool("task","Create work with name and YYYY-MM-DD start or patch by task.id. Use group for section, parentId for a subtask or an empty parentId to detach. Parent completion follows all subtasks. For operations, sources lists the data used. Done tasks can record completedOn and review (correct or error). No agent execution.",{...change,task},["id","revision","task"]),
  tool("prerequisite","Make a task wait for a task or milestone in another project. Give the dependent plan's id, revision and taskId, and the prerequisite's project ID and task ID from list and read. Operations: add (default), remove, or remove-unavailable to clear every link on the task that can't be read. Needs edit rights here and read access there. The other project is not changed. Repeating a change is safe. Use task.needs inside one project.",
    {...change,taskId:str,prerequisite:object({project:str,task:str}),operation:{type:"string",enum:["add","remove","remove-unavailable"]}},["id","revision","taskId"]),
  tool("prerequisites","Read what tasks wait for in other projects: status, owner, due date, source revision, read time and state (Complete, Waiting, Blocked, Overdue or Unavailable). Unavailable means it could not be verified, so the task stays on hold. Also lists tasks in readable projects that depend on this one. Optional taskId.",{id:str,taskId:str}),
  tool("inbox","Read a member profile and assigned tasks for an agent host or supervisor. A task with prerequisites in other projects adds their state and ready. Start it only when ready is true.",{id:str,name:str},["id","name"])
];
export function execute(run,action,args){
  const spec=tools.find(item=>item.name==="projects_"+action);
  if(!spec)throw Error("Unknown command.");
  function check(schema,value){
    if(schema.type==="object"){
      if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Expected an object.");
      for(const k of schema.required)if(!Object.hasOwn(value,k))throw Error("Missing "+k);
      for(const [k,v] of Object.entries(value)){
        if(!Object.hasOwn(schema.properties,k))throw Error("Unknown field "+k);
        check(schema.properties[k],v);
      }
    }else if(schema.type==="integer"){
      if(!Number.isSafeInteger(value)||value<schema.minimum||value>(schema.maximum??Number.MAX_SAFE_INTEGER))throw Error("Invalid page bounds.");
    }else if(schema.type==="array"){
      if(!Array.isArray(value))throw Error("Expected an array.");
      value.forEach(item=>check(schema.items,item));
    }else if(typeof value!=="string"||(schema.enum&&!schema.enum.includes(value)))throw Error("Invalid field value.");
  }
  check(spec.inputSchema,args);
  let result=run(action,args);
  if(result.plan&&planHasPrerequisites(result.plan))
    result={...result,plan:run("resolve",{id:result.id,plan:result.plan})};
  if(result.plan){
    const {prospects,sequences,deliverables,library,branding,...core}=result.plan;
    if(library||branding||prospects?.length||sequences?.length||deliverables?.length)
      return {...result,plan:core,counts:{prospects:prospects?.length,sequences:sequences?.length,deliverables:deliverables?.length}};
  }
  return result;
}
const content=value=>[{type:"text",text:JSON.stringify(value)}];
export async function stdio(run,reportId){
  const limited=reportId!==undefined;
  const exposed=limited?tools.filter(tool=>tool.name==="projects_report"):tools;
  function dispatch(action,args){
    if(limited&&(action!=="report"||args.id!==reportId))throw Error("Outside the selected project.");
    if(action==="report"){
      // Filesystem and parse errors may contain private paths or source text.
      try{return run(action,limited?{...args,isolated:true}:args)}catch{throw Error("Project report unavailable. Verify the source and access.")}
    }
    return run(action,args);
  }
  const versions=["2025-11-25","2025-06-18","2025-03-26","2024-11-05"];
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    let msg;
    try{msg=JSON.parse(line)}catch{
      console.log(JSON.stringify({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Invalid JSON"}}));continue;
    }
    if(msg?.id==null)continue;
    const {id,method,params}=msg;
    const reply={id,jsonrpc:"2.0"};
    if(msg.jsonrpc!=="2.0")reply.error={code:-32600,message:"Invalid request"};
    else if(method==="initialize")reply.result={
      protocolVersion:versions.includes(params?.protocolVersion)?params.protocolVersion:versions[0],
      capabilities:{tools:{}},serverInfo:{name:"rudi-projects",version}};
    else if(method==="ping")reply.result={};
    else if(method==="tools/list")reply.result={tools:exposed};
    else if(method==="tools/call"&&exposed.some(t=>t.name===params?.name)){
      try{reply.result={content:content(execute(dispatch,params.name.slice(9),params.arguments??{}))}}
      catch(e){reply.result={isError:true,content:content({error:e.message})}}
    }else reply.error={code:-32601,message:"Unknown method or tool"};
    console.log(JSON.stringify(reply));
  }
}
