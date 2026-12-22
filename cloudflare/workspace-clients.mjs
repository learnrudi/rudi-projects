import {canCreate,denied,result} from "./invitations.mjs";
import {baseWorkspace} from "./library-shares.mjs";

export const directoryOwner=(env,actor)=>baseWorkspace(env)&&canCreate(env,actor);
export const validId=id=>typeof id==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const revision=v=>Number.isSafeInteger(v)&&v>0;
export const clientConflict=()=>result(409,{reason:"clientChanged"});
const duplicate=()=>result(409,{reason:"clientName"});
const invalid=()=>result(400,{reason:"clientInput"});

export function clientsQuery(db,actor){
  return db.prepare("SELECT id,name,revision FROM workspace_clients WHERE owner=? ORDER BY name_key,id").bind(actor.email);
}

export const clientExists="EXISTS (SELECT 1 FROM workspace_clients WHERE owner=? AND id=? AND revision=?)";

export function destinationArgs(actor,input){
  if(!validId(input.clientId)||!revision(input.clientRevision))return null;
  return [actor.email,input.clientId,input.clientRevision];
}

// The project, revision and owner grant are checked inside the same D1 write.
// The directory never writes projects, members, invite codes, file grants or activity visible to guests.
async function filePlan(db,actor,input){
  const {slug,filingRevision:expected,clientId}=input;
  const target=destinationArgs(actor,input);
  if(typeof slug!=="string"||!/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(slug)||
     !(revision(expected)||expected===0)||(!target&&(clientId!==null||!expected)))return invalid();
  const owned=`EXISTS (SELECT 1 FROM projects p JOIN members m ON m.project=p.slug
    WHERE p.slug=? AND p.active=1 AND m.email=? AND m.role='owner' AND m.enabled=1
      AND p.client IN ('rudi-online','rudi'))`;
  const guard=owned+(target?" AND "+clientExists:"");
  const args=[slug,actor.email,...(target??[])];
  const statement=expected===0?
    db.prepare(`INSERT INTO workspace_client_plans(owner,project,client_id)
      SELECT ?,?,? WHERE ${guard} ON CONFLICT(owner,project) DO NOTHING`)
      .bind(actor.email,slug,clientId,...args):
    db.prepare(`UPDATE workspace_client_plans SET client_id=?,revision=revision+1
      WHERE owner=? AND project=? AND revision=? AND ${guard}`)
      .bind(clientId,actor.email,slug,expected,...args);
  return (await statement.run()).meta.changes===1?result(200):clientConflict();
}

export async function organize(env,actor,input){
  if(!directoryOwner(env,actor))return denied();
  const db=env.DB;
  const {action,clientId,clientRevision}=input;
  if(action==="filePlan")return filePlan(db,actor,input);
  const create=action==="createClient";
  if(!create&&!destinationArgs(actor,input))return invalid();
  if(action==="removeClient"){
    const saved=await db.prepare(`DELETE FROM workspace_clients WHERE owner=? AND id=? AND revision=?
      AND NOT EXISTS (SELECT 1 FROM workspace_client_plans WHERE owner=? AND client_id=?)`)
      .bind(actor.email,clientId,clientRevision,actor.email,clientId).run();
    return saved.meta.changes===1?result(200):clientConflict();
  }
  if(!create&&action!=="renameClient")return invalid();
  if(typeof input.name!=="string"||/[\u0000-\u001f\u007f]/.test(input.name))return invalid();
  const name=input.name.normalize("NFC").trim().replace(/\s+/g," ");
  if(!name||name.length>90)return invalid();
  const key=name.normalize("NFKC").toLowerCase();
  if(key==="unassigned")return result(400,{reason:"reservedClient"});
  const id=create?crypto.randomUUID():clientId;
  const saved=create?
    await db.prepare(`INSERT INTO workspace_clients(id,owner,name,name_key)
      VALUES(?,?,?,?) ON CONFLICT(owner,name_key) DO NOTHING`).bind(id,actor.email,name,key).run():
    await db.prepare(`UPDATE OR IGNORE workspace_clients SET name=?,name_key=?,revision=revision+1
      WHERE id=? AND owner=? AND revision=?`).bind(name,key,id,actor.email,clientRevision).run();
  if(saved.meta.changes===1)return result(create?201:200,{id});
  if(create||await db.prepare("SELECT 1 FROM workspace_clients WHERE owner=? AND name_key=? AND id!=?")
    .bind(actor.email,key,id).first())return duplicate();
  return clientConflict();
}
