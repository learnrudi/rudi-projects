import {readFileSync,writeFileSync,readdirSync,realpathSync,lstatSync,renameSync,unlinkSync,existsSync} from "node:fs";
import {join} from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {createPlan,validatePlan,putMember,memberTasks,updateTask,encodePlan,decodePlan,analytics,editRecord,recordFields,stages} from "./plan.mjs";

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
    const patch={};
    for(const k of ["name","objective","strategy","target","month"])if(k in args)patch[k]=args[k];
    return validatePlan({...plan,...patch});
  }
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
  if(input.assignee&&input.assignee.split(",").some(n=>!plan.team.some(m=>m.name===n.trim())))
    throw Error("Add the team member before assigning work.");
  return updateTask(plan,task);
}
function collection(plan,action,args){
  const key=action==="pipeline"?"prospects":action;
  const items=plan[key];
  if(!Array.isArray(items))throw Error("View unavailable for "+plan.type);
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
export function workspace(directory){
  const root=realpathSync(directory);
  function read(id){
    const file=join(root,id+suffix);
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>4000000)throw Error("Invalid plan file.");
    const raw=readFileSync(file,"utf8");
    return {id,revision:hash(raw),plan:decodePlan(raw,id).plan};
  }
  return function run(action,args={}){
    if(action==="list")return readdirSync(root).filter(f=>f.endsWith(suffix))
      .map(f=>f.slice(0,-suffix.length)).filter(valid).sort().map(id=>{
        try{const {plan,revision}=read(id);return {id,name:plan.name,type:plan.type,revision};}
        catch{return {id,error:"Unreadable plan"};}
      });
    const {id}=args;
    if(!valid(id))throw Error("Use a short lowercase plan ID with letters, digits or hyphens.");
    if(action==="read")return read(id);
    if(["analytics","prospects","pipeline","sequences","deliverables"].includes(action)){
      const {plan,revision}=read(id);
      return {id,revision,...(action==="analytics"?analytics(plan):collection(plan,action,args))};
    }
    if(action==="inbox"){
      const {plan,revision}=read(id);
      const member=plan.team.find(m=>m.name===args.name);
      if(!member)throw Error("Unknown member.");
      return {id,revision,member,objective:plan.objective,tasks:memberTasks(plan,member.name),owned:(plan.deliverables??plan.prospects).filter(r=>r.owner===member.name).map(r=>({id:r.id,name:r.name}))};
    }
    const file=join(root,id+suffix),lock=file+".lock",tmp=file+"."+randomUUID();
    writeFileSync(lock,"saving",{flag:"wx",mode:0o600});
    try{
      let plan;
      if(action==="create"||action==="initialize"){
        if(existsSync(file))throw Error("Plan already exists.");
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
  };
}
