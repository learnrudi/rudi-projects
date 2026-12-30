// Trusted operator API. The caller supplies verified registrations and a
// scoped Worker resolver. There is deliberately no web or MCP write route.
import {signature} from "./client-access.mjs";
import {verifyBindings} from "./deploy.mjs";
import {validId} from "./workspace-clients.mjs";
import {servingEpoch} from "./recovery-gate.mjs";
import {d1Receipt,verifyD1History} from "./relationships-inventory.mjs";
import {bindingCheck} from "./schema-history.mjs";
import {pendingD1Versions,readD1SchemaStatus,relationshipSchemaVersion,upgradeD1Schema} from "./schema-upgrades.mjs";
import {baseline,initializeCustomer} from "./d1-baseline.mjs";

class UpgradeHold extends Error{
  constructor(code,message){
    super(message);
    this.code=code;
  }
}

const keys=["account","worker","client","organization","uuid","database","bucket","created"];
function validate(reg){
  const {organization,client,uuid}=reg;
  if(keys.some(key=>typeof reg[key]!=="string"||!reg[key]||reg[key]!==reg[key].trim())||
     !validId(uuid)||client==="rudi-online"||
     (reg.portalDigest!==undefined&&(!/^[a-f0-9]{64}$/.test(reg.portalDigest)||client==="rudi"||reg.newDatabase))||
     (client==="rudi"?organization!=="rudi":!validId(organization)))
    throw Error("Invalid D1 registration");
}

function verifyPair(reg,live){
  const {account,worker,client,uuid,database,bucket,created}=reg;
  const {bindings,store}=live;
  if(live.account!==account||live.worker!==worker||live.database?.uuid!==uuid||
    live.database.name!==database||store?.name!==bucket||store.creation_date!==created||
    store.managed!==false||!Array.isArray(store.domains)||store.domains.length||
    !Array.isArray(bindings)||new Set(bindings.map(b=>b.name)).size!==bindings.length)
    throw new UpgradeHold("bindings","D1 or private bucket registration changed");
  const binding=reg.portalDigest?{name:"PORTAL_DIGEST",text:reg.portalDigest}:{name:"CLIENT",text:client};
  if(bindings.some(b=>b.name===(reg.portalDigest?"CLIENT":"PORTAL_DIGEST")))throw new UpgradeHold("bindings","Mixed Worker profiles");
  try{
    verifyBindings(bindings,[{name:"DB",type:"d1",id:uuid},{name:"FILES",type:"r2_bucket",bucket_name:bucket},
      {...binding,type:"plain_text"}],false);
  }catch{throw new UpgradeHold("bindings","Binding mismatch")}
}

async function snapshot(db,reg){
  const {organization,client}=reg;
  const base=await baseline(db,reg).catch(()=>{throw new UpgradeHold("baseline","Unverified Workspace schema")});
  if(base.empty)return {version:0,reason:"new",baseline:base.hash,applied:[],pending:await pendingD1Versions()};
  const {results}=await db.prepare("SELECT DISTINCT client FROM projects").all();
  if((!results.length&&reg.newDatabase!==true)||results.some(row=>row.client!==client&&
     !(client==="rudi"&&row.client==="rudi-online")))throw new UpgradeHold("partition","Unexpected project partition");
  const state=await readD1SchemaStatus(db,organization,client);
  if(state.reason==="wrong-store")throw new UpgradeHold(state.reason,"Unregistered client or organization mismatch");
  if(!["missing","current","pending"].includes(state.reason))throw new UpgradeHold(state.reason,"Unverified D1 history");
  const {version,applied,pending,enabled,opportunities,reason}=state;
  const ledger=d1Receipt({organization,client},state);
  try{verifyD1History(reg,ledger)}
  catch{throw new UpgradeHold("receipt","D1 history changed since deployment")}
  return {version,reason,baseline:base.hash,applied,pending,enabled,opportunities,ledger};
}

// A Relationships review never authorizes future Workspace versions. Bind
// the selected operation and version ceiling into the reviewed proof.
export async function openD1Upgrade(registration,resolve,scope="workspace"){
  const reg=structuredClone(registration);
  validate(reg);
  const limited=scope==="relationships";
  if(!limited&&scope!=="workspace")throw Error("Unknown upgrade scope");
  if(limited&&(reg.newDatabase||reg.portalDigest))throw Error("Expected a registered, seeded Workspace");
  const through=limited?relationshipSchemaVersion:Infinity;
  const live=await resolve(reg.worker);
  verifyPair(reg,live);
  const epoch=await servingEpoch(live.FILES).catch(()=>{throw new UpgradeHold("recovery","Recovery incomplete or unavailable")});
  const db=live.DB.withSession("first-primary");
  async function check(){
    const current=await resolve(reg.worker);
    verifyPair(reg,current);
    if(await servingEpoch(current.FILES)!==epoch||
       current.FILES!==live.FILES&&await servingEpoch(live.FILES)!==epoch)throw new UpgradeHold("recovery","Recovery epoch changed");
  }
  async function inspect(){
    const state=await snapshot(db,reg);
    await check();
    const proof=signature([scope,limited?through:null,keys.map(key=>reg[key]),reg.portalDigest,
      reg.newDatabase===true,reg.preLayout===true,epoch,bindingCheck(reg.organization),state]);
    return {organization:reg.organization,uuid:reg.uuid,...state,proof};
  }
  const apply=(proof,beforeBatch)=>applyReviewed({reg,db,live,inspect,check,through},proof,beforeBatch);
  return {inspect,apply};
}

// Reject ambiguous registrations before even resolving a Worker. A failed
// inspection cannot hide later rows or expose a provider error in a report.
export async function inspectD1Fleet(registrations,resolve){
  const selected=structuredClone(registrations);
  for(const reg of selected)validate(reg);
  for(const key of ["organization","worker","uuid","database","bucket","client"]){
    if(new Set(selected.map(reg=>reg[key])).size!==selected.length)
      throw Error("Ambiguous D1 inventory");
  }
  const rows=[];
  for(const reg of selected){
    try{
      const {inspect}=await openD1Upgrade(reg,resolve);
      rows.push(await inspect());
    }catch(error){
      const hold=error instanceof UpgradeHold?error.code:"unavailable";
      rows.push({organization:reg.organization,uuid:reg.uuid,reason:"held",hold,version:null});
    }
  }
  return rows;
}

// Apply only a single reviewed registration. A writer hold must span every
// batch. Any interruption requires a new inspection of the durable prefix.
export async function applyD1Upgrade(registration,resolve,proof){
  const operator=await openD1Upgrade(registration,resolve);
  return operator.apply(proof);
}

async function applyReviewed({reg,db,live,inspect,check,through},proof,beforeBatch){
  let before=await inspect();
  if(proof!==before.proof)throw Error("Review the current D1 upgrade first");
  if(!before.pending.length||before.version>=through)return before;
  if(await live.drain?.()!==true)throw Error("Drain writers before the D1 upgrade");
  await check();
  if((await inspect()).proof!==proof)throw Error("D1 changed during review");
  if(before.reason==="new"){
    await initializeCustomer(db,reg);
    before=await inspect();
  }
  const original=before;
  for(const step of original.pending){
    if(step.id>through)break;
    await upgradeD1Schema(db,reg.organization,reg.client,async()=>{
      await check();
      if((await inspect()).proof!==before.proof)throw Error("D1 changed between migrations");
      // A supervised upgrade can require retained evidence for every step.
      if(beforeBatch){
        await beforeBatch(before.version);
        await check();
      }
    },step.id);
    const after=await inspect();
    if(after.version!==step.id||after.applied.at(-1).checksum!==step.checksum||
       signature(after.applied.slice(0,-1))!==signature(before.applied)||
       after.baseline!==original.baseline||after.enabled!==original.enabled||
       after.opportunities!==original.opportunities)throw Error("D1 upgrade did not verify");
    before=after;
  }
  return before;
}
