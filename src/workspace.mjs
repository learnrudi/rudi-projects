import {readFileSync,writeFileSync,readdirSync,realpathSync,lstatSync,renameSync,unlinkSync,existsSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {homedir} from "node:os";
import {isAbsolute,join,resolve} from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {taskReport} from "./task-manager.mjs";
import {createPlan,validatePlan,enabled,withCapabilities,putMember,memberTasks,updateTask,editSection,editLink,encodePlan,decodePlan,analytics,editRecord,recordFields,stages} from "./plan.mjs";

import {scheduledWeek,monday,localDay} from "./weekly.mjs";

const suffix=".rudi.json";
const valid=id=>typeof id==="string"&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
const hash=raw=>createHash("sha256").update(raw).digest("hex");
function apply(action,plan,args){
  if(action==="replace"){
    if(args.plan.type!==plan.type)throw Error("Cannot change plan type.");
    return validatePlan(args.plan);
  }
  if(Object.hasOwn(recordFields,action))return editRecord(plan,action,args[action]);
  if(action==="move"){
    const {prospectId,stage,nextAction,followUp}=args;
    const update={id:prospectId,stage};
    if(nextAction!==undefined)update.nextAction=nextAction;
    if(followUp!==undefined)update.followUp=followUp;
    return editRecord(plan,"prospect",update);
  }
  if(action==="brief"){
    if(plan.type==="role"&&args.endDate!==undefined)throw Error("Roles continue without a finish date.");
    const patch={};
    for(const k of ["name","objective","strategy","target","month","endDate","domain"])if(k in args)patch[k]=args[k];
    const source=args.capabilities===undefined?plan:withCapabilities(plan,args.capabilities);
    return validatePlan({...source,...patch});
  }
  if(action==="link")return editLink(plan,args.link,args.operation,args.position);
  if(action==="section")return editSection(plan,args.name,args.previous);
  if(action==="member"){
    if(!args.member?.name)throw Error("Supply a member.");
    const old=plan.team.find(m=>m.name===args.previous);
    return putMember(plan,{...old,...args.member},args.previous);
  }
  if(action!=="task"||!args.task)throw Error("Unknown operation or missing task.");
  const input=args.task;
  const old=plan.tasks.find(t=>t.id===input.id);
  if(input.id!==undefined&&!old)throw Error("Unknown task ID.");
  const task={id:randomUUID(),group:"Planning",status:"Planned",kind:"work",assignee:"",lead:"",notes:"",needs:[],end:input.start,...old,...input};
  if(input.parentId && input.group===undefined){
    const parent=plan.tasks.find(t=>t.id===input.parentId);
    if(parent)task.group=parent.group;
  }
  if(input.assignee&&input.assignee.split(",").some(n=>!plan.team.some(m=>m.name===n.trim())))
    throw Error("Add the team member before assigning work.");
  return updateTask(plan,task);
}
function collection(plan,action,args){
  const key=action==="pipeline"?"prospects":action;
  const items=plan[key];
  if(!enabled(plan,key)||!Array.isArray(items))throw Error("View unavailable for "+plan.type);
  const people=new Map(plan.prospects?.map(p=>[p.id,p]));
  const query=args.query?.toLowerCase();
  const filtered=items.filter(row=>{
    if(args.recordId&&args.recordId!==row.id)return false;
    for(const k of ["stage","wave","prospectId","status"])if(args[k]!==undefined&&args[k]!==row[k])return false;
    const p=people.get(row.prospectId);
    return !query||[...Object.values(row),p?.name,p?.company].join(" ").toLowerCase().includes(query);
  });
  const {offset=0,limit=10}=args;
  const result={total:filtered.length,offset,items:filtered.slice(offset,offset+limit)};
  if(action==="pipeline")result.stageCounts=Object.fromEntries(stages.map(s=>[s,filtered.filter(r=>r.stage===s).length]));
  return result;
}
// macOS exposes system temp directories through /var and /tmp aliases.
// No other directory component may redirect a plan to a different owner.
function checkedDirectory(directory){
  let path=resolve(directory);
  if(process.platform==="darwin")path=path.replace(/^\/(var|tmp)(?=\/|$)/,"/private/$1");
  if(realpathSync(path)!==path)throw Error("Unexpected link in project directory.");
  return path;
}

function validFolder(folder){
  return typeof folder==="string" && isAbsolute(folder) && resolve(folder)===folder
    && !/[\u0000-\u001f]/u.test(folder);
}

function parseLocations(locations){
  if(!locations||typeof locations!=="object"||Array.isArray(locations))throw Error("Invalid project locations.");
  const routes=new Map();
  for(const [id,folder] of Object.entries(locations)){
    if(!valid(id)||!validFolder(folder))throw Error("Invalid project location.");
    routes.set(id,folder);
  }
  return routes;
}

// Count separators outside JSON string literals to detect collapsed duplicate keys.
function keyCount(raw){
  return raw.replace(/"(?:[^"\\]|\\.)*"/gu,"").split(":").length-1;
}

function registeredLocations(root){
  const file=join(homedir(),".config","rudi-projects","locations.json");
  const stat=lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return new Map();
  if(!stat.isFile()||stat.size>1000000)throw Error("Invalid project index.");
  const raw=readFileSync(file,"utf8");
  const index=JSON.parse(raw);
  if(!index||typeof index!=="object"||Array.isArray(index))throw Error("Invalid project index.");
  // JSON.parse keeps the last duplicate key. Compare structural separators
  // outside string literals with the number of surviving keys in both levels.
  let keys=0;
  let selected=new Map();
  for(const [directory,locations] of Object.entries(index)){
    if(!validFolder(directory))throw Error("Invalid project workspace.");
    const routes=parseLocations(locations);
    keys+=routes.size+1;
    if(directory===root)selected=routes;
  }
  if(keys!==keyCount(raw))throw Error("Invalid project index: duplicate keys.");
  return selected;
}

// A router can index the server without a private folder. Resolve the
// host profile only on first use, then keep this session bound to its bytes.
export function hostWorkspace(){
  const file=join(homedir(),".config","rudi-projects","workspace.json");
  let bound,run;
  return (action,args)=>{
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.size>16384)throw Error("No valid project workspace configured.");
    const raw=readFileSync(file,"utf8");
    if(run){
      if(bound!==raw)throw Error("Project workspace changed. Reopen the workspace.");
    }else{
      const profile=JSON.parse(raw);
      if(!validFolder(profile?.directory)||typeof profile.registered!=="boolean"
        ||Object.keys(profile).length!==2||keyCount(raw)!==2){
        throw Error("Invalid project workspace profile.");
      }
      run=workspace(profile.directory,profile.registered?undefined:{});
      bound=raw;
    }
    return run(action,args);
  };
}

export function workspace(directory,locations){
  const root=checkedDirectory(directory);
  const opened=lstatSync(root,{bigint:true});
  if(!opened.isDirectory())throw Error("Expected a project directory.");
  const routes=locations===undefined?registeredLocations(resolve(directory)):parseLocations(locations);
  // Keep the selected directory identity for the lifetime of the editor/MCP session.
  const targets=new Map();
  function read(id){
    const file=join(root,id+suffix);
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>4000000)throw Error("Invalid plan file.");
    const raw=readFileSync(file,"utf8");
    const saved=decodePlan(raw,id).plan;
    return {id,revision:hash(raw),plan:scheduledWeek(saved,monday(localDay()))};
  }
  return function execute(action,args={}){
    const current=lstatSync(checkedDirectory(root),{bigint:true});
    if(current.dev!==opened.dev||current.ino!==opened.ino){
      throw Error("Project workspace changed. Reopen the workspace.");
    }
    if(locations===undefined&&!isDeepStrictEqual(routes,registeredLocations(resolve(directory)))){
      throw Error("Project registration changed. Reopen the workspace.");
    }
    return run(action,args);
  };
  function run(action,args){
    if(action==="list"){
      const direct=readdirSync(root).filter(f=>f.endsWith(suffix))
        .map(f=>f.slice(0,-suffix.length)).filter(valid);
      return [...new Set([...direct,...routes.keys()])].sort().map(id=>{
        try{
          const {plan,revision}=run("read",{id});
          return {id,name:plan.name,type:plan.type,revision};
        }catch{
          return {id,error:routes.has(id)?"Unavailable or duplicate project location":"Unreadable plan"};
        }
      });
    }
    const {id}=args;
    if(routes.has(id)){
      if(lstatSync(join(root,id+suffix),{throwIfNoEntry:false}))throw Error("Duplicate project location.");
      // The editor treats ENOENT as a request for a blank plan. A missing
      // registration target must never turn navigation into creation.
      if(action==="initialize"||action==="create"){
        throw Error("Registered plan unavailable for creation. Use its direct folder explicitly.");
      }
      try{
        if(!targets.has(id))targets.set(id,workspace(routes.get(id),{}));
        return targets.get(id)(action,args);
      }
      catch(error){
        if(error.code==="ENOENT")throw Error("Registered plan unavailable.");
        throw error;
      }
    }
    if(!valid(id))throw Error("Use a short lowercase plan ID with letters, digits or hyphens.");
    if(action==="read")return read(id);
    if(action==="report"){
      const {plan,revision}=read(id);
      return {id,revision,...taskReport(plan)};
    }
    if(["analytics","prospects","pipeline","sequences","deliverables"].includes(action)){
      const {plan,revision}=read(id);
      return {id,revision,...(action==="analytics"?analytics(plan):collection(plan,action,args))};
    }
    if(action==="inbox"){
      const {plan,revision}=read(id);
      const member=plan.team.find(m=>m.name===args.name);
      if(!member)throw Error("Unknown member.");
      return {id,revision,member,objective:plan.objective,tasks:memberTasks(plan,member.name),owned:["deliverables","prospects"].flatMap(k=>enabled(plan,k)?plan[k]:[]).filter(r=>r.owner===member.name).map(r=>({id:r.id,name:r.name}))};
    }
    const file=join(root,id+suffix),lock=file+".lock",tmp=file+"."+randomUUID();
    writeFileSync(lock,"saving",{flag:"wx",mode:0o600});
    try{
      let plan;
      if(action==="create"||action==="initialize"){
        if(lstatSync(file,{throwIfNoEntry:false}))throw Error("Plan already exists.");
        plan=action==="initialize"?validatePlan(args.plan):apply("brief",createPlan(args.name,args.month,args.type),args);
      }else{
        const current=read(id);
        if(args.revision!==current.revision)throw Error("Plan changed. Read again before saving.");
        plan=apply(action,current.plan,args);
      }
      const raw=encodePlan(plan,id);
      if(Buffer.byteLength(raw)>4000000)throw Error("Plan exceeds 4 MB.");
      writeFileSync(tmp,raw,{flag:"wx",mode:0o600});
      renameSync(tmp,file);
      const revision=hash(raw);
      if(action==="move"||Object.hasOwn(recordFields,action)){
        const list=plan[action==="move"?"prospects":action+"s"];
        const key=action==="move"?args.prospectId:args[action].id;
        return {id,revision,record:key?list.find(r=>r.id===key):list.at(-1)};
      }
      return {id,revision,plan};
    }finally{
      if(existsSync(tmp))unlinkSync(tmp);
      unlinkSync(lock);
    }
  }
}
