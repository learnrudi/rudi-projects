// Local read-only operator. Trusted registration and approval arrive separately
// from the retained files. Neither the original nor a provider is opened.
import {isAbsolute,normalize,sep} from "node:path";
import {CustodyFileError,readCustodyFiles,under} from "./recovery-custody-files.mjs";
import {checksum} from "./storage.mjs";

const provenanceFields=["organization","project","record","source","sourceRevision","digest","checkpoint"];
const pointFields=["id","hash"];
const hash=/^[a-f0-9]{64}$/;
const runId=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const control=/[\x00-\x1f\x7f]/;
const opaque=value=>typeof value==="string"&&value.length>0&&value.length<=1024&&
  value.trim()===value&&!control.test(value);
const exact=(value,fields)=>value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const matches=(value,pinned,fields)=>exact(value,fields)&&fields.every(key=>value[key]===pinned[key]);
const receipt=value=>exact(value,pointFields)&&opaque(value.id)&&opaque(value.hash)&&
  runId.test(value.id)&&hash.test(value.hash);
const root=value=>opaque(value)&&isAbsolute(value)&&normalize(value)===value&&!value.endsWith(sep);
const relative=value=>opaque(value)&&!value.includes("\\")&&
  value.split(sep).every(part=>part&&part!=="."&&part!=="..");
const physical=value=>exact(value,["dev","ino"])&&Object.values(value)
  .every(part=>typeof part==="string"&&/^\d+$/.test(part));

function checkRegistration(registration,approval){
  const {sourceRoot,custodyRoot,sourceRootIdentity,custodyRootIdentity,ownerUid,operatorUid}=registration??{};
  if(registration?.organization!=="rudi"||!root(sourceRoot)||!root(custodyRoot)||
      under(sourceRoot,custodyRoot)||under(custodyRoot,sourceRoot)||
      !physical(sourceRootIdentity)||!physical(custodyRootIdentity)||
      (sourceRootIdentity.dev===custodyRootIdentity.dev&&sourceRootIdentity.ino===custodyRootIdentity.ino))
    throw Error("Invalid recovery custody registration");
  if(!Number.isSafeInteger(ownerUid)||ownerUid<0||ownerUid!==operatorUid||
      approval?.operatorUid!==operatorUid||process.getuid?.()!==operatorUid||process.geteuid?.()!==operatorUid)
    throw Error("Unverified recovery custody owner or operator");
}

export function checkCustodyExpiry(approval){
  if(!Number.isSafeInteger(approval?.expiresAt)||Date.now()>=approval.expiresAt)
    throw Error("Missing or expired recovery custody approval");
}

function checkApproval(approval,expected){
  checkCustodyExpiry(approval);
  if(!exact(expected,provenanceFields)||!provenanceFields.every(key=>opaque(expected[key]))||
      expected.organization!=="rudi"||!/^[a-z0-9-]+$/.test(expected.project)||
      !hash.test(expected.digest)||!hash.test(expected.checkpoint)||
      !matches(approval.provenance,expected,provenanceFields)||!receipt(approval.point)||
      approval.point.hash!==expected.checkpoint)
    throw Error("Recovery custody approval scope differs");
  const {sourcePath,copyPath,manifestPath,checkpointPath}=approval;
  if(![sourcePath,copyPath,manifestPath,checkpointPath].every(relative)||
      new Set([copyPath,manifestPath,checkpointPath]).size!==3)
    throw Error("Invalid recovery custody path");
}

function parse(bytes){
  try{
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    const value=JSON.parse(text);
    // Count property tokens in valid JSON, including escaped keys. Any
    // duplicate discarded by JSON.parse leaves more tokens than properties.
    const fields=text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/g);
    let count=0;
    for(const token of fields)if(token[1])count++;
    const objects=[value];
    while(objects.length){
      const item=objects.pop();
      if(!item||typeof item!=="object")continue;
      if(!Array.isArray(item))count-=Object.keys(item).length;
      objects.push(...Object.values(item));
    }
    if(count!==0)throw Error();
    return value;
  }
  catch{throw Error("Invalid recovery custody JSON")}
}

export async function verifyRecoveryCustody(input){
  const {registration,approval,expected}=structuredClone(input??{});
  checkRegistration(registration,approval);
  checkApproval(approval,expected);
  let files;
  try{files=await readCustodyFiles(registration,approval)}
  catch(error){
    // Avoid leaking private paths via system errors or subprocess diagnostics.
    if(error instanceof CustodyFileError)throw error;
    throw Error("Recovery custody filesystem verification failed");
  }
  if(!matches(parse(files.manifest),expected,provenanceFields)||
      !matches(parse(files.checkpoint),approval.point,pointFields))
    throw Error("Recovery custody retained evidence differs");
  const digest=await checksum(files.copy);
  if(digest!==expected.digest)throw Error("Recovery custody copy checksum differs");
  checkCustodyExpiry(approval);
  return Object.freeze({digest,bytes:files.copy.length});
}

async function command(){
  if(process.argv.length!==2)throw Error("Recovery custody input must come from stdin");
  const input=[];
  let size=0;
  for await(const chunk of process.stdin){
    size+=chunk.length;
    if(size>65_536)throw Error("Recovery custody input too large");
    input.push(chunk);
  }
  const {bytes}=await verifyRecoveryCustody(parse(Buffer.concat(input)));
  console.log(JSON.stringify({verified:true,bytes}));
}

if(import.meta.main){
  command().catch(()=>{
    console.error("Recovery custody verification failed");
    process.exitCode=1;
  });
}
