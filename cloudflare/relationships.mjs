import {whileAvailable} from "./recovery-gate.mjs";
import {relationshipFixtureScope,relationshipOwner,relationshipStore} from "./relationships-access.mjs";
import {readRelationshipSchema} from "./relationships-schema.mjs";
import {checksum} from "./storage.mjs";

const result=(status,data={})=>({status,data});
const denied=()=>result(403);
const conflict=()=>result(409);
const inactive={schemaReady:false,enabled:false,opportunitiesEnabled:false};
const unavailable=(reason="unavailable")=>result(503,{...inactive,reason});
const primary=env=>env.DB.withSession("first-primary");
const fixtureProject=/^relationship-fixture-[a-z0-9][a-z0-9-]{0,57}$/;
const fixtureId=/^fixture-[A-Za-z0-9_-]{1,72}$/;
const requestId=/^[A-Za-z0-9_-]{8,80}$/;
const inputFields=["requestId","recordId","expectedVersion","value"];
const text=new TextEncoder();

async function available(env,work){
  try{return await whileAvailable(env,work)}
  catch(error){
    const held=["Recovery incomplete","Recovery epoch changed"].includes(error?.message);
    return unavailable(held?"recovery-hold":"unavailable");
  }
}

async function registered(env,owner,store={sql:"1",values:[]}){
  return (await primary(env).prepare(`SELECT (${owner.sql} AND ${store.sql}) AS allowed`)
    .bind(...owner.values,...store.values).first("allowed"))===1;
}

export async function relationshipCapabilities(env,actor,scope){
  const owner=relationshipOwner(env,actor,scope);
  if(!owner)return denied();
  return available(env,async()=>{
    if(!await registered(env,owner))return denied();
    const store=relationshipStore(scope);
    const schema=await readRelationshipSchema(primary(env),scope.organization,env.CLIENT);
    if(schema.reason==="wrong-store")return denied();
    if(!schema.ready){
      if(!await registered(env,owner,store))return denied();
      return schema.reason==="unavailable"?unavailable():result(200,{...inactive,reason:"schema-unavailable"});
    }
    const row=await primary(env).prepare(`SELECT s.enabled,s.opportunities FROM relationship_settings s
      WHERE s.singleton=1 AND s.organization=? AND ${owner.sql} AND ${store.sql}`)
      .bind(scope.organization,...owner.values,...store.values).first();
    if(!row)return denied();
    return result(200,{schemaReady:true,enabled:row.enabled===1,opportunitiesEnabled:row.enabled===1&&row.opportunities===1});
  });
}

function validInput(input){
  return input&&typeof input==="object"&&!Array.isArray(input)&&
    Object.keys(input).length===inputFields.length&&inputFields.every(key=>Object.hasOwn(input,key))&&
    typeof input.requestId==="string"&&requestId.test(input.requestId)&&typeof input.recordId==="string"&&fixtureId.test(input.recordId)&&
    Number.isSafeInteger(input.expectedVersion)&&input.expectedVersion>=0&&input.expectedVersion<Number.MAX_SAFE_INTEGER&&
    typeof input.value==="string"&&text.encode(input.value).byteLength<=512;
}

function disposition(row,operation){
  if(!row)return denied();
  if(row.requestProject!==null){
    const same=row.requestProject===operation.project&&row.fingerprint===operation.fingerprint;
    if(!same)return conflict();
    if(row.version===null||row.version<row.appliedVersion)return denied();
    return result(200,{recordId:operation.recordId,version:row.appliedVersion,duplicate:true});
  }
  if(row.version===null&&operation.expectedVersion>0)return denied();
  if((row.version??0)!==operation.expectedVersion)return conflict();
}

async function state(env,project,operation){
  const {organization,actor,recordId,requestId}=operation;
  // Scope the receipt lookup to the selected initiative's current grant. Use
  // the ledger's organization/actor key to catch a reuse across initiatives.
  const query=primary(env).prepare(`WITH allowed AS (${project.sql})
    SELECT r.version,l.project AS requestProject,l.version AS appliedVersion,l.fingerprint FROM allowed p
    LEFT JOIN relationship_records r ON r.organization=? AND r.project=p.slug AND r.id=?
    LEFT JOIN relationship_receipts l ON l.organization=? AND l.actor=? AND l.request_id=?`);
  const row=await query.bind(...project.values,organization,recordId,organization,actor,requestId).first();
  return disposition(row,operation);
}

async function persist(env,project,operation){
  const {organization,actor,recordId,requestId,expectedVersion,version,value,fingerprint}=operation;
  const db=primary(env),slug=operation.project;
  const guard=sql=>db.prepare("INSERT INTO workspace_preconditions(valid) SELECT EXISTS ("+sql+")");
  const expect=guard(`SELECT 1 FROM (${project.sql}) p
    WHERE coalesce((SELECT version FROM relationship_records WHERE organization=? AND project=p.slug AND id=?),0)=?
      AND NOT EXISTS (SELECT 1 FROM relationship_receipts WHERE organization=? AND actor=? AND request_id=?)`)
    .bind(...project.values,organization,recordId,expectedVersion,organization,actor,requestId);
  const save=db.prepare(`INSERT INTO relationship_records(organization,project,id,version,value) VALUES(?,?,?,?,?)
    ON CONFLICT(organization,project,id) DO UPDATE SET version=excluded.version,value=excluded.value`)
    .bind(organization,slug,recordId,version,value);
  const event=db.prepare(`INSERT INTO relationship_events(organization,project,actor,request_id,record_id,version,action,created_at)
    VALUES(?,?,?,?,?,?,'fixture-write',?)`).bind(organization,slug,actor,requestId,recordId,version,Date.now());
  const receipt=db.prepare(`INSERT INTO relationship_receipts(organization,actor,request_id,fingerprint,project,record_id,version)
    VALUES(?,?,?,?,?,?,?)`).bind(organization,actor,requestId,fingerprint,slug,recordId,version);
  // Check all three writes before commit, including statements a trigger may
  // skip. The same scope must still be valid at the end of the transaction.
  const confirm=guard(`SELECT 1 FROM (${project.sql}) p
    JOIN relationship_records r ON r.project=p.slug AND r.organization=? AND r.id=? AND r.version=? AND r.value=?
    JOIN relationship_events e ON e.project=r.project AND e.organization=r.organization AND e.record_id=r.id
      AND e.version=r.version AND e.actor=? AND e.request_id=? AND e.action='fixture-write'
    JOIN relationship_receipts l ON l.organization=e.organization AND l.actor=e.actor AND l.request_id=e.request_id
      AND l.project=e.project AND l.record_id=e.record_id AND l.version=e.version AND l.fingerprint=?`)
    .bind(...project.values,organization,recordId,version,value,actor,requestId,fingerprint);
  await db.batch([expect,save,event,receipt,confirm]);
}

export async function writeRelationshipFixture(env,actor,scope,input){
  const owner=relationshipOwner(env,actor,scope);
  if(!owner||scope.synthetic!==true||typeof scope.project!=="string"||!fixtureProject.test(scope.project))return denied();
  if(!validInput(input))return result(400);
  return available(env,async()=>{
    const {organization,project}=scope;
    if(!(await readRelationshipSchema(primary(env),organization,env.CLIENT)).ready)return denied();
    const {recordId,expectedVersion,value}=input;
    const fingerprint=await checksum(text.encode(JSON.stringify([project,recordId,expectedVersion,value])));
    const operation={...input,organization,project,actor:actor.sub,version:expectedVersion+1,fingerprint};
    const allowed=relationshipFixtureScope(actor,scope,owner,relationshipStore(scope));
    const current=await state(env,allowed,operation);
    if(current)return current;
    try{await persist(env,allowed,operation)}
    catch{return await state(env,allowed,operation)??unavailable()}
    return result(200,{recordId,version:operation.version,duplicate:false});
  });
}
