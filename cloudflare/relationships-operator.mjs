// Trusted operator entry point. The registration and resource resolver come from
// the operator, never from a web request, MCP argument or campaign document.
import {verifyBindings} from "./deploy.mjs";
import {validId} from "./workspace-clients.mjs";
import {readRelationshipSchema,migrateRelationships} from "./relationships-schema.mjs";
import {servingEpoch,whileAvailable} from "./recovery-gate.mjs";
import {bindingCheck} from "./relationships-migrations.mjs";
import {signature} from "./client-access.mjs";

function verifyPair(approved,live){
  const {account,worker,client,organization,uuid,bucket,created}=approved;
  const {bindings,database,store}=live;
  if(!account||!worker||!client||!validId(uuid)||!bucket||!created||
    (client==="rudi"?organization!=="rudi":!validId(organization))||
    live.account!==account||live.worker!==worker||database.uuid!==uuid||
    !approved.database||database.name!==approved.database||store.name!==bucket||
    store.creation_date!==created||store.managed!==false||store.domains?.length!==0||
    !Array.isArray(bindings)||new Set(bindings.map(b=>b.name)).size!==bindings.length)
    throw Error("Unregistered or exposed Relationships storage");
  verifyBindings(bindings,[
    {type:"d1",name:"DB",id:uuid},{type:"r2_bucket",name:"FILES",bucket_name:bucket},
    {type:"plain_text",name:"CLIENT",text:client}
  ],false);
}

async function verifyPartition(db,{organization,client}){
  const {results}=await db.prepare("SELECT DISTINCT client FROM projects").all();
  if(!results.length||results.some(r=>r.client!==client&&!(client==="rudi"&&r.client==="rudi-online")))
    throw Error("Wrong database partition");
  const identity=await db.prepare("SELECT type FROM sqlite_schema WHERE name='client_workspace_identity' COLLATE NOCASE").first();
  if(client==="rudi"&&!identity)return;
  if(client==="rudi"||identity?.type!=="table")throw Error("Unregistered client database");
  const rows=await db.prepare("SELECT * FROM client_workspace_identity LIMIT 2").all();
  const [row]=rows.results;
  if(rows.results.length!==1||row.singleton!==1||row.organization!==organization||row.client!==client)
    throw Error("Client registration mismatch");
}

// resolve must return bindings for the inspected Worker and handles for the
// exact D1 UUID and R2 creation receipt. It runs again before each application.
export async function relationshipUpgrade(registration,resolve,reviewed){
  const approved=Object.freeze({...registration});
  const live=await resolve(approved.worker);
  verifyPair(approved,live);
  const epoch=await servingEpoch(live.FILES);
  // The operator owns the maintenance lock for this storage pair. Also
  // detect a competing recovery or replaced binding while writers drain.
  async function recheck(){
    const current=await resolve(approved.worker);
    verifyPair(approved,current);
    if(await servingEpoch(current.FILES)!==epoch)throw Error("Recovery epoch changed");
  }
  return whileAvailable(live,async()=>{
    const db=live.DB.withSession("first-primary");
    await verifyPartition(db,approved);
    const state=await readRelationshipSchema(db,approved.organization,approved.client);
    if(!state.ready&&!["missing","pending"].includes(state.reason))throw Error("Unverified Relationships schema");
    const digest=signature([approved.account,approved.worker,approved.client,approved.organization,
      approved.uuid,approved.database,approved.bucket,approved.created,epoch,bindingCheck(approved.organization),
      state.applied,state.pending,state.enabled,state.opportunities]);
    if(reviewed===undefined)return {...state,digest};
    if(reviewed!==digest)throw Error("Review the current storage and schema first");
    if(state.ready)return state;
    if(await live.drain?.()!==true)throw Error("Stop writers before upgrading this organization");
    await recheck();
    await verifyPartition(db,approved);
    const fresh=await readRelationshipSchema(db,approved.organization,approved.client);
    if(signature(fresh)!==signature(state))throw Error("Schema changed during review");
    return migrateRelationships(db,approved.organization,approved.client,recheck);
  });
}
