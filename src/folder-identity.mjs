// A folder of plans had no identity of its own: a path changes when the folder moves,
// and two folders can hold the same project ID. The first link to a project gives its
// folder a random ID. The recorded folder mark survives a rename and changes in a copy,
// so a copied folder cannot pass for the original until someone confirms it.
import {linkSync,lstatSync,readFileSync,realpathSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";

export class PrerequisiteError extends Error {}
const place=root=>join(root,".rudi-workspace.json");
const details=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});
// Read one line of `df -P`. A share is its server and name, without who is signed in, and
// hashed because the ID file must hold no names.
export function diskSource(text){
  const source=/^(\S.*?)\s+\d+\s+\d+\s+-?\d+\s+\d+%\s/.exec(text.split("\n")[1]??"")?.[1];
  if(/^\/dev\/[\w.-]+$/.test(source))return {device:source};
  if(!/^\/\/[^/]+\/./.test(source))return null;
  const [server,...share]=source.slice(2).split("/");
  const name=server.slice(server.lastIndexOf("@")+1).toLowerCase()+"/"+share.join("/");
  return {network:createHash("sha256").update(name).digest("hex").slice(0,32)};
}
const ask=(file,args)=>execFileSync(file,args,{encoding:"utf8",timeout:3000,stdio:["ignore","pipe","ignore"],env:{LC_ALL:"C"}});
// One answer looks at each disk once. The next one looks again, because another disk can take
// the same place while a session runs.
const volumes=new Map();
export const forgetDisks=()=>volumes.clear();
// macOS gives APFS and Mac OS Extended disks an ID when they are formatted. Creation times
// are no proof there, because a copy can keep them. FAT and ExFAT IDs can repeat.
function macDisk(root,top,birthtimeNs){
  if(volumes.has(top))return volumes.get(top);
  let mark=null;
  try{
    const {device,network}=diskSource(ask("/bin/df",["-P",root]))??{};
    if(network)mark=birthtimeNs?network+":"+birthtimeNs:null;
    else if(device){
      const info=ask("/usr/sbin/diskutil",["info","-plist",device]);
      const value=name=>new RegExp("<key>"+name+"</key>\\s*<string>([\\w-]+)</string>").exec(info)?.[1];
      if(["apfs","hfs"].includes(value("FilesystemType")))mark=value("VolumeUUID")??null;
    }
  }catch{ /* An unknown disk never vouches for a folder. */ }
  volumes.set(top,mark);
  return mark;
}
// The folder's number and its disk. A number repeats on other disks. Linux also uses one again
// after a deletion, but creation times cannot be set there, so they tell folders and disks
// apart. Returns null on a disk that can't be told apart from another.
function folderMark(root){
  const {ino,birthtimeNs,dev}=details(root);
  let top=realpathSync(root);
  for(let up=dirname(top);up!==top&&details(up)?.dev===dev;up=dirname(top))top=up;
  const disk=details(top);
  if(process.platform==="darwin"){
    const mark=macDisk(root,top,disk.birthtimeNs);
    return mark&&ino+":"+mark;
  }
  return process.platform==="linux"&&birthtimeNs&&disk.birthtimeNs?[ino,birthtimeNs,disk.birthtimeNs].join(":"):null;
}
function markToSave(root){
  const mark=folderMark(root);
  if(!mark)throw new PrerequisiteError("That folder's disk can't be identified, so a copy could pass for it. Projects on FAT, ExFAT or NFS disks can't be linked to. If it's a different kind of disk, try again.");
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
  if(!found.confirmed){
    markToSave(root); // A failed lookup is not a copied folder.
    throw new PrerequisiteError("That project's folder was copied or moved between disks. Run confirm-folder there before linking to it.");
  }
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
