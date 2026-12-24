// A folder of plans had no identity of its own: a path changes when the folder moves,
// and two folders can hold the same project ID. The first link to a project gives its
// folder a random ID. The recorded folder mark survives a rename and changes in a copy,
// so a copied folder cannot pass for the original until someone confirms it.
import {linkSync,lstatSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {randomUUID} from "node:crypto";

export class PrerequisiteError extends Error {}
const place=root=>join(root,".rudi-workspace.json");
const details=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});
// The top folder of a disk keeps its creation time when the disk is reconnected. A macOS
// update rebuilds "/", so use the data volume there. FAT and ExFAT record no time (0).
function diskMark(path,dev){
  let top=realpathSync(path);
  for(let up=dirname(top);up!==top&&details(up)?.dev===dev;up=dirname(top))top=up;
  const data="/System/Volumes/Data";
  if(top==="/"&&details(data)?.dev===dev)top=data;
  return details(top).birthtimeNs;
}
// A folder number repeats on other disks. Linux also uses one again after a deletion, so add
// the folder's creation time there. A Mac never does, and moves that time back with the
// modified date. Returns null on a disk that can't be told apart from another.
function folderMark(root){
  const {ino,birthtimeNs,dev}=details(root),disk=diskMark(root,dev);
  return disk?[ino,process.platform==="darwin"?0n:birthtimeNs,disk].join(":"):null;
}
function markToSave(root){
  const mark=folderMark(root);
  if(!mark)throw new PrerequisiteError("That folder's disk can't be told apart from a copy, as with FAT or ExFAT. Move the plans to another disk to link them.");
  return mark;
}

export function folderIdentity(root){
  const stat=lstatSync(place(root),{throwIfNoEntry:false});
  if(!stat)return null;
  let saved=null;
  if(stat.isFile()&&stat.size<=16384)try{saved=JSON.parse(readFileSync(place(root),"utf8"))}catch{ /* Reported below. */ }
  const {version,id,folders}=saved??{};
  if(version!==1||typeof id!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)||
    !Array.isArray(folders)||!folders.every(mark=>typeof mark==="string"&&mark.length<100))
    throw new PrerequisiteError("That folder's .rudi-workspace.json is damaged. Restore the file, or run confirm-folder there as a copy and link again.");
  return {id,folders,confirmed:folders.includes(folderMark(root))};
}

function writeIdentity(root,{id,folders},replace){
  const temporary=place(root)+"."+randomUUID();
  writeFileSync(temporary,JSON.stringify({version:1,id,folders}),{flag:"wx",mode:0o644});
  try{
    if(replace)renameSync(temporary,place(root));
    else{
      // Two first links at once must agree on one ID. A hard link never replaces the winner.
      try{linkSync(temporary,place(root))}
      catch(error){
        if(error.code==="EEXIST")return;
        if(!["ENOTSUP","EOPNOTSUPP","EPERM","ENOSYS"].includes(error.code))throw error;
        if(!folderIdentity(root))renameSync(temporary,place(root));
      }
    }
  }finally{
    if(lstatSync(temporary,{throwIfNoEntry:false}))unlinkSync(temporary);
  }
}

export function ensureIdentity(root){
  let found=folderIdentity(root);
  if(!found){
    try{writeIdentity(root,{id:randomUUID(),folders:[markToSave(root)]})}
    catch(error){
      if(!["EACCES","EPERM","EROFS"].includes(error.code))throw error;
      throw new PrerequisiteError("That project's folder has no ID yet and is read only. Someone who can edit it must run confirm-folder there first.");
    }
    found=folderIdentity(root);
  }
  if(!found.confirmed)
    throw new PrerequisiteError("That project's folder was copied or moved between disks. Run confirm-folder there before linking to it.");
  return found.id;
}

// A person states what a copied, restored or remounted folder is. Never guess.
export function confirmIdentity(root,as){
  if(!["original","copy"].includes(as))throw Error("Confirm the folder as original or copy.");
  const here=markToSave(root);
  if(as==="copy"){
    // This also replaces a damaged file. Its old ID is gone, so old links stay Unavailable.
    writeIdentity(root,{id:randomUUID(),folders:[here]},true);
    return {workspace:folderIdentity(root).id,confirmed:true};
  }
  const found=folderIdentity(root);
  if(!found)writeIdentity(root,{id:randomUUID(),folders:[here]});
  else if(!found.confirmed)writeIdentity(root,{id:found.id,folders:[...found.folders,here]},true);
  return {workspace:folderIdentity(root).id,confirmed:true};
}
