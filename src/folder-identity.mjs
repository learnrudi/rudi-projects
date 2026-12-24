// A folder of plans had no identity of its own: a path changes when the folder moves,
// and two folders can hold the same project ID. The first link to a project gives its
// folder a random ID. The recorded folder number (inode) survives a rename and changes
// in a copy, so a copied folder cannot pass for the original until someone confirms it.
import {linkSync,lstatSync,readFileSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {randomUUID} from "node:crypto";

export class PrerequisiteError extends Error {}
const place=root=>join(root,".rudi-workspace.json");
const folderNumber=root=>String(lstatSync(root,{bigint:true}).ino);

export function folderIdentity(root){
  const stat=lstatSync(place(root),{throwIfNoEntry:false});
  if(!stat)return null;
  if(!stat.isFile()||stat.size>16384)throw Error("Invalid workspace identity.");
  const {version,id,folders}=JSON.parse(readFileSync(place(root),"utf8"));
  if(version!==1||typeof id!=="string"||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)||
    !Array.isArray(folders)||!folders.every(n=>/^\d{1,20}$/.test(n)))throw Error("Invalid workspace identity.");
  return {id,folders,confirmed:folders.includes(folderNumber(root))};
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
    try{writeIdentity(root,{id:randomUUID(),folders:[folderNumber(root)]})}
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
  const found=folderIdentity(root),here=folderNumber(root);
  if(!found||as==="copy")writeIdentity(root,{id:randomUUID(),folders:[here]},!!found);
  else if(!found.confirmed)writeIdentity(root,{id:found.id,folders:[...found.folders,here]},true);
  return {workspace:folderIdentity(root).id,confirmed:true};
}
