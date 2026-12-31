// Trusted Node supervisor only. No web route, environment switch, or implicit
// authority to stop writers, create an approval, start a proxy or send mail.
import {openD1Upgrade} from "./d1-rollout.mjs";
import {servingEpoch} from "./recovery-gate.mjs";
import {checkCustodyExpiry} from "./recovery-custody.mjs";
import {recoveryOperator} from "./recovery-operator.mjs";
import {inventory} from "./recovery-files.mjs";
import {evidenceHash,legacyFingerprint,readPoint,verifyDisabled,verifyPointFiles,verifySource} from "./rudi-upgrade-evidence.mjs";
import {rudiUpgradeTarget} from "./rudi-upgrade-target.mjs";
import {relationshipSchemaVersion} from "./schema-upgrades.mjs";

const writers=["web","mcp","scheduled","direct"];
const digest=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);

async function requireDrain(check,deployment,checkpoint,lease){
  const status=await check(deployment);
  const now=Date.now();
  if(!digest(checkpoint)||status?.checkpoint!==checkpoint||status.restoreReady!==true||
      status.exclusive!==true||status.deployment!==deployment||
      !digest(status.lease)||lease!==undefined&&status.lease!==lease||
      !Number.isSafeInteger(status.observedAt)||Math.abs(now-status.observedAt)>30_000||
      status.observedAt>now||!Number.isSafeInteger(status.expiresAt)||status.expiresAt<=now||
      writers.some(name=>status.writers?.[name]!=="drained"))
    throw Error("Require a current exclusive writer drain");
  return status.lease;
}

// Only the trusted host supplies these capabilities. The hold must remain
// enforced outside this process even if a batch or a receipt write fails.
export async function openRudiUpgrade({operator,readRegistration,bindings,maintenance,receipts,custody}){
  if(relationshipSchemaVersion!==2||typeof maintenance?.check!=="function"||
      typeof maintenance.consume!=="function"||typeof receipts?.read!=="function"||
      typeof receipts.retain!=="function"||typeof bindings!=="function")
    throw Error("Missing supervised upgrade provider");
  const {registration,inspect,deployment,owner,slugs}=await rudiUpgradeTarget(operator,readRegistration);
  const checked=structuredClone(custody);
  const checkpoint=checked.approval.point.hash;
  const lease=await requireDrain(key=>maintenance.check(key),deployment,checkpoint);
  let lost=false;
  const check=async()=>{
    if(lost)throw Error("Lost exclusive writer drain");
    try{await requireDrain(key=>maintenance.check(key),deployment,checkpoint,lease)}
    catch{lost=true;throw Error("Lost exclusive writer drain")}
  };
  const {DB,FILES}=await bindings(Object.freeze({...registration,deployment}));
  const session=DB.withSession("first-primary");
  if(!session?.batch||!session.prepare||!FILES?.get)throw Error("Native binding unavailable");
  // The evidence and DDL must share the same sequence of D1 bookmarks.
  const primary={prepare:sql=>session.prepare(sql),batch:async statements=>{
    await check();
    // No asynchronous work between the approval check and dispatch.
    checkCustodyExpiry(checked.approval);
    return session.batch(statements);
  }};
  const pinnedDB={withSession(mode){
    if(mode!=="first-primary")throw Error("Unverified session mode");
    return primary;
  }};
  const query=async(sql,params=[])=>{
    const result=await session.prepare(sql).bind(...params).all();
    if(result.success===false||!Array.isArray(result.results))throw Error("Unverified primary read");
    return result.results;
  };
  const context={query,owner,slugs,registration,FILES};
  const epoch=await servingEpoch(FILES);
  const resolve=async worker=>{
    if(worker!==registration.worker)throw Error("Unexpected upgrade destination");
    const current=await inspect();
    if(await servingEpoch(FILES)!==epoch)throw Error("Recovery changed during migration");
    await check();
    return {...current,DB:pinnedDB,FILES,drain:async()=>{await check();return true}};
  };
  const migration=await openD1Upgrade(registration,resolve,"relationships");
  const key=evidenceHash([deployment,checked.approval.point]);
  const state={migration,resolve,context,checked,receipts,key,epoch,lease,deployment};
  let used=false;

  async function apply(proof,approvalId){
    if(used||!digest(proof)||!digest(approvalId))throw Error("Fresh review required");
    used=true;
    const before=await review(state);
    if(before.proof!==proof||before.complete)throw Error("Review current migration first");
    if(await maintenance.consume({deployment,lease,proof,approvalId})!==true)throw Error("Missing exact human approval");
    if(before.version===0)await retain(receipts,key,"origin",before.origin);
    const confirmed=await review(state,true);
    if(confirmed.proof!==proof)throw Error("Migration evidence changed after review");
    if(before.version<2){
      try{await migration.apply(before.schemaProof,version=>beforeStep(state,before.origin,version))}
      catch(error){
        // A failed D1 batch is normally diagnosed by schema readback. Surface
        // the original hold instead when local approval expired at dispatch.
        await check();
        checkCustodyExpiry(checked.approval);
        throw error;
      }
    }
    return finish(state,operator,before.origin);
  }
  async function preview(){
    const {version,pending,proof,complete,steps}=await review(state);
    return {deployment,version,pending,steps,proof,complete};
  }
  return {preview,apply};
}

async function beforeStep(state,origin,version){
  const {receipts,key,context,checked}=state;
  if(evidenceHash(await receipts.read(key,"origin"))!==evidenceHash(origin)||
      await verifySource(context,checked,version)!==origin.source||
      await legacyFingerprint(context)!==origin.legacy)
    throw Error("Migration evidence changed before batch");
  await verifyDisabled(context.query,version);
}

async function retain(receipts,key,phase,value){
  const prior=await receipts.read(key,phase);
  if(prior===null)await receipts.retain(key,phase,structuredClone(value));
  if(evidenceHash(await receipts.read(key,phase))!==evidenceHash(value))throw Error("Independent receipt not confirmed");
}

async function review(state,requireOrigin=false){
  const {migration,context,checked,receipts,key,epoch,lease,deployment}=state;
  const schema=await migration.inspect();
  const {version,proof:schemaProof}=schema;
  if(![0,1,2].includes(version))throw Error("Unexpected migration version");
  await verifyDisabled(context.query,version);
  const source=await verifySource(context,checked,version);
  const legacy=await legacyFingerprint(context);
  const origin={deployment,lease,epoch,source,legacy,baseline:schema.baseline};
  const retained=await receipts.read(key,"origin");
  if((requireOrigin||version!==0||retained!==null)&&evidenceHash(retained)!==evidenceHash(origin))
    throw Error("Missing or changed original migration evidence");
  const post=await receipts.read(key,"verified");
  if(post!==null){
    if(version!==2||post.origin!==evidenceHash(origin)||evidenceHash(post.ledger)!==evidenceHash(schema.ledger))
      throw Error("Mismatched completion receipt");
    await verifyPost(context,post.point);
  }
  const selected=schema.pending.filter(step=>step.id<=relationshipSchemaVersion);
  const pending=selected.map(row=>row.id);
  if((await migration.inspect()).proof!==schemaProof)throw Error("Schema changed during review");
  const steps=[...schema.applied,...selected].map(({id,checksum})=>({id,checksum}));
  return {version,pending,steps,schemaProof,origin,complete:post!==null,
    proof:evidenceHash(["rudi-relationships-v2",key,origin,schemaProof,post])};
}

async function verifyPost(context,point){
  const target=await readPoint(context,point);
  if(!target.relationships?.boundary||evidenceHash(target)!==evidenceHash(await inventory(context.query)))
    throw Error("Unverified post-upgrade checkpoint");
  await verifyPointFiles(context.FILES,target);
}

async function finish(state,operator,origin){
  const {migration,context,resolve,receipts,key}=state;
  const {registration}=context;
  const after=await review(state);
  if(after.version!==2||after.complete||evidenceHash(after.origin)!==evidenceHash(origin))
    throw Error("Migration did not preserve the reviewed data");
  const recovery=recoveryOperator(operator,registration,{
    drain:async()=>false,retain:async()=>{throw Error("Restore is not a migration")}
  });
  await resolve(registration.worker);
  const point=await recovery.capture();
  await verifyPost(context,point);
  const schema=await migration.inspect();
  if(schema.proof!==after.schemaProof||await legacyFingerprint(context)!==origin.legacy)
    throw Error("Migration changed during checkpoint");
  await retain(receipts,key,"verified",{origin:evidenceHash(origin),ledger:schema.ledger,point});
  const result=await review(state);
  if(!result.complete)throw Error("Hold for final verification");
  return {version:2,enabled:false,opportunities:false,verified:true};
}
