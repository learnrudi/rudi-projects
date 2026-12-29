import {lstatSync,readdirSync,readFileSync,realpathSync} from "node:fs";
import {join} from "node:path";
import {isDeepStrictEqual} from "node:util";

const filename="initiative.rudi.json";
const inspect=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});

// A migrated edition permanently reserves the old exclusive-create path.
// Validate the directory before inspecting its marker. Ordinary save locks are files.
export const guardText="Workforce initiative tree v1. Permanent protection against flat writers. Do not remove.\n";
function reservation(flat){
  const path=flat+".lock",dir=inspect(path);
  if(!dir?.isDirectory())return null;
  const marker=join(path,"README.md"),stat=inspect(marker);
  if(!stat?.isFile()||stat.nlink!==1n||stat.size!==BigInt(Buffer.byteLength(guardText))||
    realpathSync(marker)!==marker||readFileSync(marker,"utf8")!==guardText)
    throw Error("Unrecognized initiative reservation. Stop and verify the migration.");
  return [dir.dev,dir.ino,stat.dev,stat.ino];
}

// A caller using the old flags must not create a flat shadow of a nested plan.
// Do not follow directories through links or read the nested file here.
export function guardFlatSave(root,id){
  const folder=join(root,id);
  if(inspect(folder)?.isDirectory()&&(inspect(join(folder,filename))||inspect(join(folder,"hosted.json"))))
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
    if(child?.isDirectory()&&inspect(join(folder,"hosted.json")))
      throw Error("Hosted initiative. Check the verified workspace link and use the online editor.");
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
    const guard=reservation(flat);
    if(guard&&!record)throw Error("Reserved initiative is not nested. Check migration status.");
    const key={path,folder:record?[child.dev,child.ino]:null,guard};
    if(opened.has(id)&&!isDeepStrictEqual(opened.get(id),key))
      throw Error("Initiative location changed. Reopen the workspace.");
    opened.set(id,key);
    return path;
  }
  function lock(id,flat){
    file(id,flat); // Pin the same destination and guard for writes and dependency checks.
    return flat+(opened.get(id).guard?".tree.lock":".lock");
  }
  return {ids,file,lock};
}
