import {execFile} from "node:child_process";
import {constants} from "node:fs";
import {lstat,open,realpath} from "node:fs/promises";
import {dirname,join,sep} from "node:path";
import {promisify} from "node:util";

const exec=promisify(execFile);
const noFollow=constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK;
const jsonLimit=65_536;
const libraryLimit=1_048_576;

export class CustodyFileError extends Error {}

const identity=stat=>({dev:String(stat.dev),ino:String(stat.ino)});
const sameIdentity=(first,next)=>first.dev===next.dev&&first.ino===next.ino;
const sameAccess=(first,next)=>sameIdentity(first,next)&&first.uid===next.uid&&
  first.gid===next.gid&&first.mode===next.mode;
const sameFile=(first,next)=>sameAccess(first,next)&&first.size===next.size&&
  first.nlink===next.nlink&&first.ctimeNs===next.ctimeNs&&first.mtimeNs===next.mtimeNs;
const inspect=path=>lstat(path,{bigint:true});

export const under=(root,path)=>path===root||path.startsWith(root+sep);

async function checkAcl(path,restricted){
  // Darwin can grant access with an ACL even when the POSIX mode is 0600.
  // The ancestors may have deny entries, such as the one on a macOS home.
  if(process.platform!=="darwin")return;
  const {stdout}=await exec("/bin/ls",["-lde",path],{encoding:"utf8",timeout:5000,maxBuffer:65536});
  const [, ...entries]=stdout.trimEnd().split("\n");
  if(entries.some(entry=>restricted||!/^\s+\d+: .+ deny [a-z_,]+$/.test(entry)))
    throw new CustodyFileError("Unsafe recovery custody ACL");
}

async function directoryStatus(path,restricted,uid){
  const stat=await inspect(path);
  const mode=stat.mode;
  const trustedAncestor=(stat.uid===0n||stat.uid===uid)&&
    ((mode&0o022n)===0n||(stat.uid===0n&&(mode&0o1000n)!==0n));
  const privateDirectory=stat.uid===uid&&(mode&0o7077n)===0n&&(mode&0o500n)===0o500n;
  if(!stat.isDirectory()||!(restricted?privateDirectory:trustedAncestor))
    throw new CustodyFileError("Unsafe recovery custody directory");
  await checkAcl(path,restricted);
  return stat;
}

async function fileStatus(path,uid){
  const stat=await inspect(path);
  if(!stat.isFile()||stat.nlink!==1n||stat.uid!==uid||
      (stat.mode&0o7177n)!==0n||(stat.mode&0o400n)===0n)
    throw new CustodyFileError("Unsafe recovery custody file");
  await checkAcl(path,true);
  return stat;
}

async function syncReceiptMarker(file,path,rootIdentity){
  // The marker may have been visible when the writer was interrupted. Flush
  // the same verified descriptor and its registered parent before acceptance.
  const dir=await open(dirname(path),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{
    if(!sameIdentity(identity(await dir.stat({bigint:true})),rootIdentity))
      throw new CustodyFileError("Recovery custody root differs from registration");
    await file.sync();
    await dir.sync();
  }finally{await dir.close()}
}

async function readFile(path,status,limit,markerRoot){
  if(status.size<1n||status.size>BigInt(limit))throw new CustodyFileError("Unexpected recovery custody file size");
  const file=await open(path,noFollow);
  try{
    if(!sameFile(status,await file.stat({bigint:true})))throw new CustodyFileError("Recovery custody file changed");
    const bytes=Buffer.alloc(Number(status.size));
    let offset=0;
    while(offset<bytes.length){
      const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);
      if(!bytesRead)throw new CustodyFileError("Recovery custody file changed");
      offset+=bytesRead;
    }
    if(markerRoot)await syncReceiptMarker(file,path,markerRoot);
    if(!sameFile(status,await file.stat({bigint:true})))throw new CustodyFileError("Recovery custody file changed");
    return bytes;
  }finally{await file.close()}
}

function directories(paths){
  const result=new Set();
  for(const path of paths){
    const chain=[];
    for(let parent=dirname(path);parent!==dirname(parent);parent=dirname(parent))chain.unshift(parent);
    chain.unshift(sep);
    for(const parent of chain)result.add(parent);
  }
  return result;
}

async function verifyRoots(roots,registered,states){
  for(const [index,root] of roots.entries()){
    if(await realpath(root)!==root||!sameIdentity(identity(states.get(root)),registered[index]))
      throw new CustodyFileError("Recovery custody root differs from registration");
  }
}

function requireNativeFilesystem(){
  if(!["darwin","linux"].includes(process.platform)||!constants.O_NOFOLLOW||!constants.O_NONBLOCK)
    throw new CustodyFileError("Unsupported recovery custody filesystem");
}

export async function verifyCustodyDirectory({root,rootIdentity,ownerUid}){
  requireNativeFilesystem();
  const uid=BigInt(ownerUid), states=new Map();
  for(const path of directories([join(root,"receipt")]))
    states.set(path,await directoryStatus(path,path===root,uid));
  await verifyRoots([root],[rootIdentity],states);
}

export async function verifyCustodyWorkingDirectory({root,rootIdentity,ownerUid}){
  const state=await directoryStatus(".",true,BigInt(ownerUid));
  if(await realpath(".")!==root||!sameIdentity(identity(state),rootIdentity))
    throw new CustodyFileError("Recovery custody root differs from registration");
}

export async function readOptionalCustodyFile(path,ownerUid,markerRoot){
  const uid=BigInt(ownerUid);
  let state;
  try{state=await inspect(path)}
  catch(error){
    if(error.code==="ENOENT")return null;
    throw error;
  }
  if(!sameFile(state,await fileStatus(path,uid)))throw new CustodyFileError("Recovery custody file changed");
  const bytes=await readFile(path,state,jsonLimit,markerRoot);
  if(!sameFile(state,await fileStatus(path,uid)))throw new CustodyFileError("Recovery custody file changed");
  return bytes;
}

export async function readCustodyFiles(registration,approval){
  requireNativeFilesystem();
  const {sourceRoot,custodyRoot,sourceRootIdentity,custodyRootIdentity,ownerUid}=registration;
  const paths=[
    join(sourceRoot,approval.sourcePath),join(custodyRoot,approval.copyPath),
    join(custodyRoot,approval.manifestPath),join(custodyRoot,approval.checkpointPath)
  ];
  const roots=[sourceRoot,custodyRoot];
  const uid=BigInt(ownerUid);
  const ancestors=new Map();
  for(const path of directories(paths)){
    const restricted=roots.some(root=>under(root,path));
    ancestors.set(path,await directoryStatus(path,restricted,uid));
  }
  await verifyRoots(roots,[sourceRootIdentity,custodyRootIdentity],ancestors);

  const states=[];
  for(const path of paths)states.push(await fileStatus(path,uid));
  const unique=new Set(states.map(stat=>stat.dev+"/"+stat.ino));
  if(unique.size!==paths.length)throw new CustodyFileError("Aliased recovery custody file");

  const [copy,manifest,checkpoint]=await Promise.all([
    readFile(paths[1],states[1],libraryLimit),
    readFile(paths[2],states[2],jsonLimit),
    readFile(paths[3],states[3],jsonLimit)
  ]);
  for(const [index,path] of paths.entries()){
    if(!sameFile(states[index],await fileStatus(path,uid)))throw new CustodyFileError("Recovery custody file changed");
  }
  for(const [path,state] of ancestors){
    const restricted=roots.some(root=>under(root,path));
    if(!sameAccess(state,await directoryStatus(path,restricted,uid)))
      throw new CustodyFileError("Recovery custody directory changed");
  }
  return {copy,manifest,checkpoint};
}
