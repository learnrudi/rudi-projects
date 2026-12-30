import {checksum} from "./storage.mjs";
import {validId} from "./workspace-clients.mjs";

// The first registered upgrade created these names. Keep that history as
// the single ledger for the store when appending new Workspace upgrades.
const ledger="SELECT id,organization,checksum,applied_at FROM relationship_migrations ORDER BY id";
const recordMigration="INSERT INTO relationship_migrations(id,organization,checksum) VALUES(?,?,?)";
const settings="SELECT singleton,organization,enabled,opportunities FROM relationship_settings LIMIT 2";
const identity="SELECT singleton,organization,client FROM client_workspace_identity LIMIT 2";
const projectColumns="PRAGMA table_info(projects)";
const registeredObject="SELECT type FROM sqlite_schema WHERE name COLLATE NOCASE='client_workspace_identity'";
const baseClients=["rudi","rudi-online"];
const untracked=["projects","client_workspace_identity"];

const status=(reason,fields={})=>({ready:false,reason,enabled:false,opportunities:false,version:0,applied:[],pending:[],...fields});
const primary=db=>db?.withSession?.("first-primary")??db;
const normalize=sql=>sql.replace(/;$/,"").replace(/\s+/g," ").trim();
const objectName=sql=>sql.match(/^CREATE (?:TABLE|TRIGGER|INDEX|VIEW) (\w+)/)?.[1]??"";
const managed=rows=>rows.filter(row=>!untracked.includes(row.name.toLowerCase()));
const summary=({id,name,checksum,schema})=>({id,name,checksum,objects:schema.length});

export function versionedSteps(steps){
  return Promise.all(steps.map(async step=>{
    const source=new TextEncoder().encode(JSON.stringify([step,recordMigration]));
    return {...step,checksum:await checksum(source)};
  }));
}

export function bindingCheck(organization){
  const base=organization==="rudi";
  const correct=base?`NOT EXISTS (${registeredObject})`:
    `EXISTS (${registeredObject} AND type='table')
      AND (SELECT count(*) FROM client_workspace_identity)=1
      AND EXISTS (SELECT 1 FROM client_workspace_identity WHERE singleton=1 AND typeof(singleton)='integer'
        AND organization COLLATE BINARY=? AND client COLLATE BINARY=?)`;
  return `SELECT CASE WHEN ${correct} THEN 1 ELSE json('invalid binding') END`;
}

async function applyStep(db,step,organization,client){
  const guard=db.prepare(bindingCheck(organization));
  const check=organization==="rudi"?guard:guard.bind(organization,client);
  const statements=[check,...step.schema.map(sql=>db.prepare(sql))];
  if(step.bind)statements.push(db.prepare(step.bind).bind(organization));
  statements.push(db.prepare(recordMigration).bind(step.id,organization,step.checksum));
  // Read back even after a lost reply or a competing runner. The receipt and
  // schema are durable together or the version stays pending.
  try{
    await db.batch(statements);
  }catch{
    return;
  }
}

async function readBatch(db,...sql){
  const rows=await db.batch(sql.map(statement=>db.prepare(statement)));
  return rows.map(result=>result.results);
}

function inventoryFor(prefixes){
  const owned=prefixes.flatMap(prefix=>["name","tbl_name"].map(key=>`lower(${key}) GLOB '${prefix}*'`));
  return `SELECT name,type,sql FROM sqlite_schema WHERE sql IS NOT NULL
    AND (name COLLATE NOCASE IN ('projects','client_workspace_identity')
      OR tbl_name COLLATE NOCASE='client_workspace_identity' OR ${owned.join(" OR ")})`;
}

function sameSchema(rows,steps){
  const expected=new Map(steps.flatMap(step=>step.schema.map(sql=>[objectName(sql),normalize(sql)])));
  return rows.length===expected.size&&rows.every(row=>expected.get(row.name)===normalize(row.sql));
}

function legacyProjectKey(objects,columns){
  const keys=columns.filter(row=>row.pk>0);
  return objects.some(row=>row.name==="projects"&&row.type==="table")&&
    keys.length===1&&keys[0].name==="slug"&&keys[0].type.toUpperCase()==="TEXT";
}

function matchesIdentity(rows,organization){
  return rows.length===1&&rows[0].singleton===1&&rows[0].organization===organization;
}

function validTarget(organization,client){
  if(organization==="rudi")return baseClients.includes(client);
  return validId(organization)&&typeof client==="string"&&client.length>0&&client===client.trim()&&
    !baseClients.includes(client);
}

function hasExpectedIdentity(objects,organization){
  const found=objects.find(row=>row.name.toLowerCase()==="client_workspace_identity");
  return organization==="rudi"?!found:found?.type==="table";
}

function matchesRegistration(rows,organization,client){
  return organization==="rudi"||matchesIdentity(rows,organization)&&rows[0].client===client;
}

function appliedVersion(step,row){
  return {...summary(step),appliedAt:row.applied_at,outcome:"applied"};
}

function proposedVersion(step){
  return {...summary(step),outcome:"pending"};
}

function matchesReceipt(step,row){
  return step.id===row.id&&step.checksum===row.checksum&&Number.isSafeInteger(row.applied_at)&&row.applied_at>0;
}

async function inspectHistory(read,inventory,steps,organization,client){
  if(!validTarget(organization,client))return status("wrong-store");
  const [initial,columns]=await read(inventory,projectColumns);
  if(!legacyProjectKey(initial,columns)||!hasExpectedIdentity(initial,organization))return status("wrong-store");
  const registered=organization==="rudi"?[]:[identity];
  const present=managed(initial);
  if(!present.length){
    const [binding]=registered.length?await read(...registered):[];
    return matchesRegistration(binding,organization,client)?
      status("missing",{organization,pending:steps.map(proposedVersion)}):status("wrong-store");
  }
  if(!["relationship_settings","relationship_migrations"].every(name=>
    present.some(row=>row.name===name&&row.type==="table")))return status("drift");

  const [objects,history,flags,binding]=await read(inventory,ledger,settings,...registered);
  const applied=steps.slice(0,history.length);
  if(!hasExpectedIdentity(objects,organization)||!matchesRegistration(binding,organization,client)||
    history.some(row=>row.organization!==organization)||!matchesIdentity(flags,organization))return status("wrong-store");
  if(!history.length||history.length!==applied.length||
    applied.some((step,index)=>!matchesReceipt(step,history[index]))||
    !sameSchema(managed(objects),applied))return status("drift");

  const ready=history.length===steps.length;
  return status(ready?"current":"pending",{ready,organization,version:history.at(-1).id,
    enabled:flags[0].enabled===1,opportunities:flags[0].opportunities===1,
    pending:steps.slice(history.length).map(proposedVersion),
    applied:applied.map((step,index)=>appliedVersion(step,history[index]))});
}

function checkPlan(steps,prefixes){
  if(!prefixes.length||prefixes.some(prefix=>!/^[a-z][a-z0-9_]*_$/.test(prefix)))
    throw Error("Invalid D1 upgrade namespace.");
  if(!steps.length||steps.some((step,index)=>step.id!==index+1||!step.schema.length||
    step.schema.some(sql=>!prefixes.some(prefix=>objectName(sql).startsWith(prefix)))))
    throw Error("Invalid D1 upgrade registry.");
}

// Definitions are additive, ordered and app-owned. A new upgrade registers
// its expected SQL objects and namespace after the retained history.
export function createD1SchemaHistory(plan,prefixes){
  checkPlan(plan,prefixes);
  const inventory=inventoryFor(prefixes);
  const lookup=(read,steps,organization,client=organization==="rudi"?"rudi":undefined)=>
    inspectHistory(read,inventory,steps,organization,client);
  const inspect=async (run,organization,client)=>{
    try{return await lookup((...sql)=>Promise.all(sql.map(statement=>run(statement,[]))),
      await versionedSteps(plan),organization,client);}
    catch{return status("unavailable");}
  };
  const readStore=async (target,steps,organization,client)=>{
    if(!target)return status("wrong-store");
    try{return await lookup((...sql)=>readBatch(target,...sql),steps,organization,client);}
    catch{return status("unavailable");}
  };
  const read=async (db,organization,client)=>{
    try{return await readStore(primary(db),await versionedSteps(plan),organization,client);}
    catch{return status("unavailable");}
  };

  async function upgrade(db,organization,client,beforeBatch,through=plan.length){
    if(!Number.isSafeInteger(through)||through<1||through>plan.length)throw Error("Unknown D1 schema version.");
    const target=primary(db),steps=await versionedSteps(plan);
    const verified=()=>readStore(target,steps,organization,client);
    let current=await verified();
    for(const step of steps.slice(0,through)){
      if(current.version>=step.id)continue;
      if(!["missing","pending"].includes(current.reason))break;
      // A rejected maintenance check is separate from a lost D1 response.
      await beforeBatch?.();
      await applyStep(target,step,organization,client);
      current=await verified();
      if(current.version<step.id)throw Error("D1 migration step "+step.id+" did not verify ("+current.reason+").");
    }
    if(current.version<through)throw Error("D1 migration refused: "+current.reason+".");
    return current;
  }
  return {read,inspect,upgrade};
}
