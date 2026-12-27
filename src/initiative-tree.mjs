import {lstatSync,readdirSync,realpathSync} from "node:fs";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";

const filename="initiative.rudi.json";
const inspect=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});

// A caller using the old flags must not create a flat shadow of a nested plan.
// Do not follow directories through links or read the nested file here.
export function guardFlatSave(root,id){
  const folder=join(root,id);
  if(inspect(folder)?.isDirectory()&&inspect(join(folder,filename)))
    throw Error("Nested initiative present. Check the location and reopen with --initiative-tree.");
}

// Only direct children of the explicitly opened owner folder are candidates.
// In particular, never search documents, activity, or a linked directory.
export function initiativeTree(root){
  const opened=new Map();
  function ids(valid){
    return readdirSync(root,{withFileTypes:true})
      .filter(entry=>entry.isDirectory()&&valid(entry.name))
      .filter(entry=>inspect(join(root,entry.name,filename)))
      .map(entry=>entry.name);
  }
  function file(id,flat){
    const folder=join(root,id);
    const child=inspect(folder);
    if(child?.isSymbolicLink())throw Error("Linked initiative directory.");
    const nested=join(folder,filename);
    const record=child?.isDirectory()&&inspect(nested);
    const legacy=inspect(flat);
    if(record&&legacy)throw Error("Duplicate initiative location. Resolve the conflict before opening.");
    if(!record&&!legacy)throw Error("No existing initiative. Check the selected folder.");
    const path=record?nested:flat;
    const stat=record||legacy;
    if(!stat.isFile()||stat.nlink!==1n||realpathSync(path)!==path)
      throw Error("Invalid initiative location.");
    // A plan file changes inode on every atomic save. Its parent must stay put.
    const key=record?[nested,child.dev,child.ino]:[flat];
    if(opened.has(id)&&!isDeepStrictEqual(opened.get(id),key))
      throw Error("Initiative location changed. Reopen the workspace.");
    opened.set(id,key);
    return path;
  }
  return {ids,file};
}
