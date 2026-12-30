// Trusted supervisor only. An independent registration grants exactly one
// migration receipt key. The upstream writer hold and approval still apply.
import {spawnSync} from "node:child_process";
import {constants,readFileSync} from "node:fs";
import {open} from "node:fs/promises";
import {isAbsolute,join,normalize,sep} from "node:path";
import {fileURLToPath} from "node:url";
import {evidenceHash} from "./rudi-upgrade-evidence.mjs";
import {readOptionalCustodyFile,verifyCustodyDirectory,verifyCustodyWorkingDirectory}
  from "./recovery-custody-files.mjs";

const origin=["deployment","lease","epoch","source","legacy","baseline"];
const verified=["origin","ledger","point"];
const ledger=["owner","version","applied"];
const applied=["id","checksum","appliedAt","outcome"];
const point=["id","hash"];
const receiptLimit=8192;
const exact=(value,fields)=>value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const hash=value=>typeof value==="string"&&value.length===64&&/^[0-9a-f]+$/.test(value);
const uuid=value=>typeof value==="string"&&value.length===36&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);

function authorize(registration){
  const {organization,root,rootIdentity,ownerUid,operatorUid,key,expiresAt}=registration??{};
  if(organization!=="rudi"||typeof root!=="string"||!isAbsolute(root)||root!==normalize(root)||
      root.endsWith(sep)||/[\x00-\x1f\x7f]/.test(root)||!exact(rootIdentity,["dev","ino"])||
      !Object.values(rootIdentity).every(value=>typeof value==="string"&&/^\d+$/.test(value))||!hash(key)||
      !Number.isSafeInteger(ownerUid)||ownerUid<0||ownerUid!==operatorUid||
      ownerUid!==process.getuid?.()||ownerUid!==process.geteuid?.())
    throw Error("Invalid migration receipt registration");
  if(!Number.isSafeInteger(expiresAt)||Date.now()>=expiresAt)
    throw Error("Migration receipt registration expired");
}

function name(registration,key,phase){
  if(!hash(key)||key!==registration.key||!["origin","verified"].includes(phase))
    throw Error("Unexpected migration receipt key or phase");
  return key+"."+phase+".json";
}

function validOrigin(value){
  return exact(value,origin)&&origin.every(key=>key==="epoch"?value.epoch===null||uuid(value.epoch):hash(value[key]));
}

function validLedger(value){
  return exact(value,ledger)&&hash(value.owner)&&value.version===2&&
    Array.isArray(value.applied)&&value.applied.length===2&&value.applied.every((row,index)=>
      exact(row,applied)&&row.id===index+1&&hash(row.checksum)&&
      Number.isSafeInteger(row.appliedAt)&&row.appliedAt>0&&row.outcome==="applied");
}

function validVerified(value){
  return exact(value,verified)&&hash(value.origin)&&validLedger(value.ledger)&&
    exact(value.point,point)&&uuid(value.point.id)&&hash(value.point.hash);
}

function format(key,phase,value){
  if(!(phase==="origin"?validOrigin(value):validVerified(value)))throw Error("Invalid migration receipt value");
  const checksum=evidenceHash([key,phase,value]);
  return Buffer.from(JSON.stringify({version:1,key,phase,value,checksum})+"\n");
}

function parse(bytes,key,phase){
  if(bytes.length>receiptLimit)throw Error("Invalid migration receipt file");
  const envelope=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  // Exact encoding detects duplicate fields, partial writes, and mismatched
  // files. The migration operator separately verifies the pinned values.
  if(!bytes.equals(format(key,phase,envelope?.value)))throw Error("Invalid migration receipt file");
  return envelope.value;
}

async function checkedRoot(registration){
  authorize(registration);
  await verifyCustodyDirectory(registration);
  authorize(registration);
}

function ioFailure(){
  return Error("Migration receipt storage could not be verified");
}

function seal(key,phase,value){
  return Buffer.from(evidenceHash(["durable",key,phase,value])+"\n");
}

async function readReceipt(registration,key,phase){
  const filename=name(registration,key,phase);
  await checkedRoot(registration);
  const path=join(registration.root,filename);
  const bytes=await readOptionalCustodyFile(path,registration.ownerUid);
  const marker=await readOptionalCustodyFile(path+".durable",registration.ownerUid,registration.rootIdentity);
  await checkedRoot(registration);
  if(bytes===null&&marker===null)return null;
  if(!bytes||!marker)throw ioFailure();
  const value=parse(bytes,key,phase);
  if(!marker.equals(seal(key,phase,value)))throw ioFailure();
  return value;
}

async function checkOrigin(registration,key,completion){
  const original=await readReceipt(registration,key,"origin");
  if(original===null||evidenceHash(original)!==completion.origin)throw Error("Migration receipt origin differs");
}

export async function openMigrationReceipts(input){
  const registration=structuredClone(input);
  try{await checkedRoot(registration)}
  catch{throw ioFailure()}
  return Object.freeze({
    async read(key,phase){
      try{
        const value=await readReceipt(registration,key,phase);
        if(phase==="verified"&&value!==null)await checkOrigin(registration,key,value);
        return value;
      }catch{throw ioFailure()}
    },
    async retain(key,phase,input){
      try{
        name(registration,key,phase);
        const value=structuredClone(input);
        format(key,phase,value);
        if(phase==="verified")await checkOrigin(registration,key,value);
        await checkedRoot(registration);
        // The child opens the entry relative to its pinned working directory.
        // The parent never writes through a pathname that can be substituted.
        const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url)],{
          cwd:registration.root,input:JSON.stringify({registration,key,phase,value}),
          stdio:["pipe","ignore","ignore"],timeout:5000
        });
        if(result.status!==0)throw ioFailure();
        const readback=await readReceipt(registration,key,phase);
        if(readback===null||evidenceHash(readback)!==evidenceHash(value))throw ioFailure();
        if(phase==="verified")await checkOrigin(registration,key,readback);
      }catch{throw ioFailure()}
    }
  });
}

async function writeOnce(dir,filename,bytes){
  const flags=constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW;
  const file=await open(filename,flags,0o600);
  try{
    await file.writeFile(bytes);
    await file.sync();
  }finally{await file.close()}
  await dir.sync();
}

async function persist({registration,key,phase,value}){
  const filename=name(registration,key,phase);
  const bytes=format(key,phase,value);
  authorize(registration);
  if(phase==="verified")await checkOrigin(registration,key,value);
  await verifyCustodyWorkingDirectory(registration);
  authorize(registration);
  const dir=await open(".",constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{
    // A complete JSON file can be visible before either sync succeeds.
    // Publish its matching marker only after both have completed.
    if(await readOptionalCustodyFile(filename+".durable",registration.ownerUid)!==null)throw ioFailure();
    await writeOnce(dir,filename,bytes);
    authorize(registration);
    await writeOnce(dir,filename+".durable",seal(key,phase,value));
  }finally{await dir.close()}
}

if(import.meta.main){
  try{await persist(JSON.parse(readFileSync(0,"utf8")))}
  catch{process.exitCode=1}
}
