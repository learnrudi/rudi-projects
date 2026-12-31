import {sectionNames,capabilitiesFor} from "../src/plan.mjs";
import {versionSnapshot} from "../src/initiative-versions.mjs";
import {latest,versionAccess} from "./version-index.mjs";
import {readD1SchemaStatus} from "./schema-upgrades.mjs";

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const clean=value=>(value??"").trim().replace(/\s+/g," ");

function describeSections(before,after){
  if(same(before,after))return;
  const added=after.filter(s=>!before.includes(s)),removed=before.filter(s=>!after.includes(s));
  if(added.length&&removed.length)return "Restructured sections";
  if(added.length)return added.length===1?"Added "+added[0]:"Added "+added.length+" sections";
  if(removed.length)return removed.length===1?"Removed "+removed[0]:"Removed "+removed.length+" sections";
  return "Reordered sections";
}

// Compare effective plan structure, never incidental JSON order, dates, status,
// task metadata, tab preferences or the order in which an agent sent fields.
export function structuralChange(before,after){
  const changes=[];
  const sections=describeSections(sectionNames(before),sectionNames(after));
  if(sections)changes.push(sections);
  for(const [field,label] of [["objective","objective"],["strategy","strategy"],["target","success measure"]]){
    if(clean(before[field])!==clean(after[field]))changes.push("Updated "+label);
  }
  if(!same([...capabilitiesFor(before)].sort(),[...capabilitiesFor(after)].sort()))changes.push("Changed plan tools");
  if(!changes.length)return;
  const label=changes.length===1?changes[0]:"Updated "+changes.length+" parts of the plan";
  return {label,reason:changes.join(" · ")};
}

// Retain the exact previous scope without numbering ordinary edits. Each
// unchanged field is already present in the new immutable snapshot.
function priorFields(before,after){
  const prior={};
  for(const key of Object.keys(before)){
    if(same(before[key],after[key]))continue;
    if(!["tasks","deliverables","evidence"].includes(key)){
      prior[key]=before[key];
      continue;
    }
    const next=new Map(after[key].map(item=>[item.id,item]));
    prior[key]=before[key].map(item=>same(item,next.get(item.id))?item.id:item);
  }
  return prior;
}

export function readCheckpoint(snapshot){
  const {prior,...saved}=snapshot;
  if(!prior)return {snapshot:saved};
  const before={...saved,...prior};
  for(const key of ["tasks","deliverables","evidence"]){
    if(!prior[key])continue;
    const next=new Map(saved[key].map(item=>[item.id,item]));
    before[key]=prior[key].map(item=>typeof item==="string"?next.get(item):item);
  }
  return {snapshot:saved,before};
}

// These statements run AFTER the guarded update, in its same atomic batch.
// A losing writer's fresh revision never matches. Compute the next number
// inside SQLite so a simultaneous manual checkpoint cannot be overwritten.
export async function checkpointStatements(db,owner,project,document,revision,source){
  const before=JSON.parse(project.document),after=JSON.parse(document);
  const change=structuralChange(before,after);
  if(!change||!owner)return [];
  const schema=await readD1SchemaStatus(db,"rudi","rudi-online");
  if(["missing","pending"].includes(schema.reason)&&schema.version<3)return [];
  if(!schema.ready||schema.version<3)throw Error("Cannot verify version history for a structural edit.");
  const old=versionSnapshot(before),next=versionSnapshot(after);
  const keys=[project.slug,owner,revision];
  const where=versionAccess+" AND revision=?";
  const start=db.prepare(`INSERT INTO initiative_version_records
    (project,number,revision,label,reason,actor,saved_at,snapshot)
    SELECT slug,1,?,'Original plan','Before the first structural change.',edited_by,edited_at,?
      FROM projects WHERE ${where} AND ${latest}=0`)
    .bind(project.revision,JSON.stringify(old),...keys);
  const current=db.prepare(`INSERT INTO initiative_version_records
    (project,number,revision,label,reason,actor,saved_at,snapshot)
    SELECT slug,${latest}+1,revision,?,?,edited_by,edited_at,?
      FROM projects WHERE ${where}`)
    .bind(change.label,change.reason,JSON.stringify({...next,prior:priorFields(old,next)}),...keys);
  const activity=db.prepare(`INSERT INTO plan_activity(project,event_key,revision,saved_at,details)
    SELECT slug,'version:'||${latest},revision,edited_at,
      json_object('kind','version','number',${latest},'automatic',1,'source',?)
      FROM projects WHERE ${where}`)
    .bind(source,...keys);
  return [start,current,activity];
}
