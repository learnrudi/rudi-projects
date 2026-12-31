import {create as createPrivate} from "./workspace.mjs";
import {builtInTabs,enabled} from "../src/plan.mjs";
import {versionAccess,guarded,header,catalog,editCatalog,menuData,versionTicket,versionReason,versionsInstalled} from "./version-index.mjs";
import {versionSnapshot,compareVersions,restoreScope} from "../src/initiative-versions.mjs";
import {suggestion,decideMilestone} from "./version-proposals.mjs";
import {readCheckpoint} from "./version-checkpoints.mjs";
export {versionsInstalled};
import {checksum,maxRow} from "./storage.mjs";

const result=(status,data={})=>({status,data});
const size=value=>new TextEncoder().encode(value);
const natural=n=>Number.isSafeInteger(n)&&n>=0;
const text=(s,max)=>typeof s==="string"&&s.trim()&&s.length<=max&&!/[\x00-\x1f]/.test(s);
const exact=(data,...keys)=>Object.keys(data).length===keys.length&&keys.every(k=>Object.hasOwn(data,k));
function snapshotInsert(ctx,version,revision,snapshot,label,reason,sourceRevision=revision){
  const {db,slug,actor,time}=ctx;
  return db.prepare(`INSERT INTO initiative_version_records
    (project,number,revision,label,reason,actor,saved_at,snapshot)
    SELECT slug,?,?,?,?,?,?,? FROM projects WHERE ${guarded} RETURNING number`)
    .bind(version,sourceRevision,label,reason,actor.sub,time,JSON.stringify(snapshot),slug,actor.email,revision,version-1,ctx.meta);
}

function activity(ctx,revision,number,restore){
  const {db,slug,actor,time}=ctx;
  const details=JSON.stringify({kind:"version",number,restore});
  return db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT slug,?,revision,?,? FROM projects WHERE ${guarded}
      AND EXISTS(SELECT 1 FROM initiative_version_records v
        WHERE v.project=projects.slug AND v.number=? AND v.saved_at=? AND v.actor=?)
      AND NOT EXISTS(SELECT 1 FROM plan_activity a WHERE a.project=projects.slug AND a.event_key=?)`)
    .bind("version:"+number,time,details,slug,actor.email,revision,number,ctx.meta,number,time,actor.sub,"version:"+number);
}

async function saveVersion(ctx,input){
  const {db,revision,head,live}=ctx;
  if(!exact(input,"action","revision","head","label","reason")||
    !text(input.label,100)||!text(input.reason,600))return result(400);
  const version=head+1;
  const [insert]=await db.batch([
    snapshotInsert(ctx,version,revision,live,input.label.trim(),input.reason.trim()),
    activity(ctx,revision,version)
  ]);
  return insert.results.length?result(200,{version,revision}):result(409);
}

async function applyRestore(ctx,input,next,snapshot){
  const {db,slug,actor,revision,head,live,time}=ctx;
  const preserve=ctx.checkpoint!==revision;
  const fresh=crypto.randomUUID(),version=head+(preserve?2:1);
  const update=db.prepare(`UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=?
    WHERE ${guarded} RETURNING revision`)
    .bind(next,fresh,actor.sub,time,slug,actor.email,revision,head,ctx.meta);
  // Preserve any edits since the last version. Never duplicate an existing checkpoint.
  const [saved]=await db.batch([update,
    ...(preserve?[snapshotInsert(ctx,head+1,fresh,live,"Before restoring V"+input.from,"Automatic checkpoint before a reviewed restore.",revision)]:[]),
    snapshotInsert(ctx,version,fresh,snapshot,"Restored from V"+input.from,input.reason.trim()),
    activity(ctx,fresh,version,input.from)
  ]);
  return saved.results.length?result(200,{revision:fresh,version}):result(409);
}

async function restore(ctx,input,source){
  const apply=input.action==="restore";
  if(apply?!exact(input,"action","revision","head","from","review","reason")||!text(input.reason,600):
      !exact(input,"action","revision","head","from"))return result(400);
  let candidate;
  try{candidate=restoreScope(ctx.plan,source)}catch{return result(422)}
  const next=JSON.stringify(candidate);
  if(size(next).length>maxRow)return result(413);
  const snapshot=versionSnapshot(candidate),changes=compareVersions(ctx.live,snapshot);
  const review=await checksum(size(JSON.stringify([ctx.slug,ctx.revision,ctx.head,ctx.meta,input.from,next])));
  if(!apply)return result(200,{changes,review});
  if(input.review!==review||!changes.length)return result(409);
  return applyRestore(ctx,input,next,snapshot);
}

const copyFields=["id","name","group","kind","status","start","end","needs","notes","priority",
  "parentId","cadence","repeatFrom","resumeStatus","completedOn"];
function copyTask(task,time){
  const result={assignee:"",lead:""};
  for(const key of copyFields)if(Object.hasOwn(task,key))result[key]=task[key];
  if(task.prerequisites?.length||task.hiddenPrerequisites)result.hiddenPrerequisites=true;
  if(task.retired)result.retired={by:"Workspace",reason:"Retired in the copied plan.",at:time};
  return result;
}

// The new retirement timestamp describes this copy. Ignore it only for retry comparison.
function copyIdentity(plan){
  return {...plan,tasks:plan.tasks.map(task=>task.retired?
    {...task,retired:{...task.retired,at:null}}:task)};
}

async function copyVersion(ctx,input,snapshot){
  const {slug,actor,revision,head,meta,env}=ctx;
  const {type,brief,sections,tasks,decisions=[],deliverables}=snapshot;
  const plan={...brief,name:input.label.trim(),type,sections,team:[],
    tasks:tasks.map(task=>copyTask(task,ctx.time))};
  if(enabled(plan,"deliverables"))plan.deliverables=deliverables.map(d=>({...d,owner:""}));
  plan.tabs=builtInTabs(plan);
  if(type==="project"||decisions.length)plan.tabs.push({id:"custom-decisions",name:"Decisions",visible:true,items:decisions});
  // The new private initiative has no copied grants, bindings, uploads or automation.
  const source={copyIdentity,key:[slug,input.from,input.requestId],sql:"EXISTS(SELECT 1 FROM projects WHERE "+guarded+")",
    values:[slug,actor.email,revision,head,meta]};
  return createPrivate(env,actor,{action:"save",plan},source);
}

async function readData(ctx,input){
  const {db,slug,actor}=ctx;
  const scoped=(sql,...args)=>db.prepare(sql).bind(slug,actor.email,...args);
  const list=input.action==="list";
  const queries=[scoped(header+(list?"":",document")+" FROM projects WHERE "+versionAccess)];
  if(list)queries.push(db.prepare(catalog)
    .bind(actor.sub,slug,actor.email));
  else if(!["rename","trash","recover"].includes(input.action))for(const n of [input.from,input.to]){
    if(n)queries.push(scoped("SELECT snapshot,"+versionReason+" AS reason FROM initiative_version_records v WHERE project IN (SELECT slug FROM projects WHERE "+versionAccess+") AND number=?",n));
  }
  const [current,first,second]=await db.batch(queries);
  const row=current.results[0];
  if(!row)return result(403);
  if(row.revision!==input.revision&&(list||await versionTicket(slug,row)!==input.revision)||
    !list&&input.head!==row.head)return result(409);
  if(list){
    const menu=await menuData(slug,actor,row,first.results);
    menu.suggestion=suggestion(row);
    const versions=first.results.filter(v=>v.number>row.trash).map(({number,label,reason,saved_at,revision})=>
      ({number,label,reason,saved_at,revision}));
    return result(200,{head:row.head,versions,menu});
  }
  const {revision,head,trash,meta,checkpoint}=row;
  Object.assign(ctx,{head,revision,trash,meta,checkpoint});
  if(["approve","decline"].includes(input.action))return decideMilestone(ctx,input,row);
  if(["rename","trash","recover"].includes(input.action))return editCatalog(ctx,input);
  if(input.from&&input.from<=trash||input.to&&input.to<=trash)return result(404);
  const plan=JSON.parse(row.document);
  Object.assign(ctx,{plan,live:versionSnapshot(plan)});
  if(input.action==="save")return saveVersion(ctx,input);
  if(input.action==="copy"&&!input.from)return copyVersion(ctx,input,ctx.live);
  if(!first?.results.length||second&&!second.results.length)return result(404);
  const from=JSON.parse(first.results[0].snapshot);
  if(input.action==="copy")return copyVersion(ctx,input,from);
  if(input.action==="compare"){
    const to=second?JSON.parse(second.results[0].snapshot):ctx.live;
    return result(200,{changes:compareVersions(from,to)});
  }
  if(input.action==="view"){
    const {snapshot,before}=readCheckpoint(from);
    return result(200,{snapshot,reason:first.results[0].reason,
      changes:before?compareVersions(before,snapshot):undefined});
  }
  return restore(ctx,input,from);
}

function validRequest(input){
  if(!input||typeof input.revision!=="string")return false;
  if(input.action==="list")return exact(input,"action","revision");
  if(!natural(input.head))return false;
  if(input.action==="decline"||input.action==="approve"){
    if(!natural(input.proposalId)||!input.proposalId)return false;
    const keys=["action","revision","head","proposalId"];
    if(input.action==="decline")return exact(input,...keys);
    return exact(input,...keys,"label","reason")&&text(input.label,100)&&text(input.reason,600);
  }
  if(input.action==="save")return input.from===undefined&&input.to===undefined;
  if(!natural(input.from))return false;
  const common=["action","revision","head","from"];
  if(input.action==="copy")return exact(input,...common,"label","requestId")&&text(input.label,90)&&
    typeof input.requestId==="string"&&/^[a-f0-9-]{36}$/.test(input.requestId);
  if(input.action==="recover")return input.from===0&&exact(input,...common);
  if(!input.from)return false;
  if(input.action==="rename")return text(input.label,100)&&exact(input,...common,"label");
  if(input.action==="trash")return exact(input,...common);
  if(input.action==="view")return exact(input,"action","revision","head","from");
  if(input.action==="compare")return natural(input.to)&&exact(input,"action","revision","head","from","to");
  return ["preview","restore"].includes(input.action)&&input.to===undefined;
}

// Called only after the Worker's origin, signed identity and portfolio checks.
export async function versionRequest(env,actor,slug,input,time=new Date().toISOString()){
  if(actor.email!==env.WORKSPACE_OWNER||!actor.sub||env.CLIENT!=="rudi"||
    env.ORGANIZATION&&env.ORGANIZATION!=="rudi")return result(403);
  if(!validRequest(input))return result(400);
  const db=env.DB.withSession("first-primary");
  if(!await versionsInstalled(db))return result(503);
  return readData({db,actor,slug,env,time},input);
}
