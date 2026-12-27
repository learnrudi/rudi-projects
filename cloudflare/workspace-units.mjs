import {denied,result} from "./invitations.mjs";
import {directoryOwner,validId} from "./workspace-clients.mjs";

// Units classify work within this workspace. No write touches access grants or client registrations.
export function unitQueries(db,email){
  return [
    db.prepare("SELECT enabled,version FROM workspace_unit_settings WHERE owner=?").bind(email),
    db.prepare("SELECT id,name,revision FROM workspace_units WHERE owner=? ORDER BY name_key").bind(email)
  ];
}
const changed=()=>result(409,{reason:"unitChanged"});
const invalid=()=>result(400,{reason:"unitInput"});
const enabled="EXISTS (SELECT 1 FROM workspace_unit_settings WHERE owner=? AND version=? AND enabled=1)";

async function configure(db,email,input){
  if(typeof input.enabled!=="boolean"||!(input.version===null||validId(input.version)))return invalid();
  const version=crypto.randomUUID();
  const write=input.version===null?
    db.prepare("INSERT INTO workspace_unit_settings(owner,enabled,version) VALUES(?,?,?) ON CONFLICT DO NOTHING")
      .bind(email,Number(input.enabled),version):
    db.prepare("UPDATE workspace_unit_settings SET enabled=?,version=? WHERE owner=? AND version=?")
      .bind(Number(input.enabled),version,email,input.version);
  const batch=[write];
  if(input.version===null&&input.enabled){
    for(const name of ["Education","Engineering","Operations","Growth"]){
      batch.push(db.prepare("INSERT INTO workspace_units(id,owner,name,name_key) SELECT ?,?,?,? WHERE "+enabled)
        .bind(crypto.randomUUID(),email,name,name.toLowerCase(),email,version));
    }
  }
  const [saved]=await db.batch(batch);
  return saved.meta.changes===1?result(200):changed();
}

async function assign(db,email,input){
  const {slug,id,revision,assignment,version}=input;
  const clear=id===null;
  if(typeof slug!=="string"||!/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(slug)||
    !Number.isSafeInteger(assignment)||assignment<0||(!assignment&&clear)||
    !clear&&(!validId(id)||!Number.isSafeInteger(revision)||revision<1))return invalid();
  const destination=clear?"":" AND EXISTS (SELECT 1 FROM workspace_units WHERE owner=? AND id=? AND revision=?)";
  const scope=enabled+" AND EXISTS (SELECT 1 FROM projects p JOIN members m ON p.slug=m.project "+
    "WHERE p.active=1 AND p.client IN ('rudi','rudi-online') AND p.slug=? AND m.email=? AND m.enabled=1 AND m.role='owner')"+destination;
  const guard=[email,version,slug,email,...(clear?[]:[email,id,revision])];
  const save=assignment?
    db.prepare("UPDATE workspace_unit_plans SET unit_id=?,revision=revision+1 WHERE owner=? AND project=? AND revision=? AND "+scope)
      .bind(id,email,slug,assignment,...guard):
    db.prepare("INSERT INTO workspace_unit_plans(owner,project,unit_id) SELECT ?,?,? WHERE "+scope+" ON CONFLICT DO NOTHING")
      .bind(email,slug,id,...guard);
  return (await save.run()).meta.changes===1?result(200):changed();
}

export async function unitAction(env,actor,input){
  if(!directoryOwner(env,actor))return denied();
  const {DB:db}=env;
  const {email}=actor;
  const {action,version,id,revision}=input;
  if(action==="configureUnits")return configure(db,email,input);
  if(!validId(version))return invalid();
  if(action==="assignUnit")return assign(db,email,input);
  if(typeof input.name!=="string"||/[\u0000-\u001f\u007f]/.test(input.name))return invalid();
  const name=input.name.normalize("NFC").trim().replace(/\s+/g," ");
  const key=name.normalize("NFKC").toLowerCase();
  if(!name||name.length>56||["all business units","no business unit"].includes(key))return invalid();
  const create=action==="createUnit";
  if(!create&&(action!=="renameUnit"||!validId(id)||!Number.isSafeInteger(revision)||revision<1))return invalid();
  const write=create?
    db.prepare("INSERT INTO workspace_units(id,owner,name,name_key) SELECT ?,?,?,? WHERE "+enabled+" ON CONFLICT DO NOTHING")
      .bind(crypto.randomUUID(),email,name,key,email,version):
    db.prepare("UPDATE OR IGNORE workspace_units SET name=?,name_key=?,revision=revision+1 WHERE owner=? AND id=? AND revision=? AND "+enabled)
      .bind(name,key,email,id,revision,email,version);
  if((await write.run()).meta.changes===1)return result(create?201:200);
  const duplicate=await db.prepare("SELECT 1 FROM workspace_units WHERE owner=? AND name_key=? AND id!=?")
    .bind(email,key,create?"":id).first();
  return duplicate?result(409,{reason:"duplicateUnit"}):changed();
}
