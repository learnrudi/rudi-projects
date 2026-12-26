// Trusted, single-writer operator only. No restore endpoint in the Worker.
// All callbacks are scoped to one verified database and private bucket.
import {checksum} from "./storage.mjs";
import {holdKey,readyKey,servingEpoch} from "./recovery-gate.mjs";
import {inventory,archiveFiles,verifyFiles} from "./recovery-files.mjs";
import {permissions,reconcile} from "./recovery-access.mjs";

const encode=s=>new TextEncoder().encode(s);
const decode=b=>new TextDecoder().decode(b);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ledgerKey=id=>"recovery/v1/runs/"+id+".json";

async function evidence(io,receipt){
  if(!/^[a-f0-9-]{36}$/.test(receipt?.id))throw Error("Invalid recovery receipt");
  const bytes=await io.read(ledgerKey(receipt.id));
  if(!bytes||await checksum(bytes)!==receipt.hash)throw Error("Missing or changed recovery evidence");
  const record=JSON.parse(decode(bytes));
  if(!io.scope||record.scope!==io.scope||record.id!==receipt.id)
    throw Error("Recovery identity mismatch");
  return record;
}

// Keep the returned receipt separately from both storage systems.
async function save(io,record){
  const bytes=encode(JSON.stringify(record));
  const receipt={id:record.id,hash:await checksum(bytes)};
  await io.put(ledgerKey(record.id),bytes);
  await evidence(io,receipt);
  return Object.freeze(receipt);
}

export async function capturePoint(io){
  const target=await inventory(io.query);
  await archiveFiles(io,target.files);
  const bookmark=await io.bookmark();
  if(!bookmark||typeof bookmark!=="string"||!same(target,await inventory(io.query)))
    throw Error("Unstable recovery point");
  return save(io,{scope:io.scope,id:crypto.randomUUID(),bookmark,target});
}

export function gateReader(read){
  return {async get(key){
    const bytes=await read(key);
    if(bytes===null)return null;
    return {size:bytes.length,text:async()=>decode(bytes)};
  }};
}

async function requireHold(io,id){
  const current=await io.read(holdKey);
  if(!current||decode(current)!==id)throw Error("Wrong recovery run");
  const ready=await io.read(readyKey);
  if(ready&&decode(ready)===id)throw Error("Recovery already released");
}

async function checkPoint(io,point){
  const {target,bookmark}=await evidence(io,point);
  if(!target||!bookmark)throw Error("Invalid recovery point");
  return {target,bookmark};
}

// Releasing is deliberately the last operation. Keep the hold until a supervisor
// can retry verification with the original pinned receipt after an interruption.
export async function finishRecovery(io,receipt){
  const {id}=receipt;
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error("Invalid recovery receipt");
  await requireHold(io,id);
  const {point,current}=await evidence(io,receipt);
  const {target}=await checkPoint(io,point);
  if(!same(await inventory(io.query),target))throw Error("Wrong restored revision");
  const denied=await reconcile(io.query,current);
  const result=await verifyFiles(io,target.files,true);
  await verifyFiles(io,target.files);
  if(!same(target,await inventory(io.query))||!same(current,await permissions(io.query)))
    throw Error("Permissions or project contents differ from the verified records");
  await evidence(io,point);
  await evidence(io,receipt);
  await requireHold(io,id);
  await io.put(readyKey,encode(id));
  if(await servingEpoch(gateReader(io.read))!==id)throw Error("Release not verified");
  return {...result,denied};
}

export async function recover(io,point){
  const previous=await servingEpoch(gateReader(io.read));
  const {bookmark}=await checkPoint(io,point);
  const id=crypto.randomUUID();
  if(previous===null)await io.put(readyKey,encode(crypto.randomUUID()));
  await io.put(holdKey,encode(id));
  await requireHold(io,id);
  // No other writers may remain, including already-started jobs and direct API clients.
  if(await io.drain(id)!==true)throw Error("Writers have not drained");
  const current=await permissions(io.query);
  const receipt=await save(io,{scope:io.scope,id,point,current});
  await io.retain(receipt);
  await evidence(io,receipt);
  if(!same(current,await permissions(io.query)))throw Error("Access changed during capture");
  await requireHold(io,id);
  await io.restore(bookmark);
  return finishRecovery(io,receipt);
}
