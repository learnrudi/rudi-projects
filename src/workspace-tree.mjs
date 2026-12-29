// A workspace is one explicitly selected owner. Search only these categories,
// never the contents of documents, activity, or other neighboring folders.
import {lstatSync,mkdirSync,readdirSync,readFileSync,realpathSync,unlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {initiativeTree} from "./initiative-tree.mjs";

const categories=new Map([["projects","project"],["campaigns","campaign"],["operations","role"]]);
const workspaceAreas=Object.freeze(["documents","research","deliverables","activity","activity/handoffs","activity/reviews","activity/evidence"]);

// Hosted folders contain supporting material only. A link reserves the ID, but
// cannot authorize network access or be interpreted as a writable local plan.
export function hostedLink({client,slug,type,registration}){
  if(typeof client!=="string"||client.length<2||client.length>47||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(client)||
    typeof slug!=="string"||slug.length<2||slug.length>64||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||
    !["project","campaign"].includes(type)||typeof registration!=="string"||!/^[a-f0-9]{64}$/.test(registration))
    throw Error("Invalid hosted initiative identity.");
  return {version:1,client,slug,type,registration,url:"https://"+client+".learnrudi.com/projects/"+slug};
}

function hosted(folder,slug,type){
  const path=join(folder,"hosted.json"),stat=inspect(path);
  if(!stat)return false;
  if(!stat.isFile()||stat.nlink!==1n||stat.size>2048n||realpathSync(path)!==path||inspect(join(folder,"initiative.rudi.json")))
    throw Error("Unsafe or conflicting hosted initiative.");
  const value=JSON.parse(readFileSync(path,"utf8"));
  const expected=hostedLink({...value,slug,type});
  if(Object.keys(value).length!==Object.keys(expected).length||Object.keys(expected).some(key=>value[key]!==expected[key]))throw Error("Hosted initiative link mismatch.");
  return true;
}
const inspect=path=>lstatSync(path,{bigint:true,throwIfNoEntry:false});
const directoryOptions={mode:0o700};
const exclusive={flag:"wx",mode:0o600};

function directory(path){
  const stat=inspect(path);
  if(!stat)return;
  if(!stat.isDirectory()||realpathSync(path)!==path)throw Error("Invalid workspace directory. Check for links or incorrect casing.");
  return stat.dev+":"+stat.ino;
}

// A mistaken flat create must not shadow a categorized plan. Check the
// requested ID only, without following a link or opening another record.
export function guardGroupedSave(root,id){
  for(const category of categories.keys()){
    const parent=join(root,category);
    if(!inspect(parent)?.isDirectory())continue;
    const path=join(parent,id);
    if(inspect(path)?.isDirectory()&&(inspect(join(path,"initiative.rudi.json"))||inspect(join(path,"hosted.json"))))
      throw Error("Categorized initiative present. Reopen with --workspace-tree.");
  }
}

export function workspaceTree(root){
  const parents=new Map(),opened=new Map();
  function parent(category){
    const path=join(root,category),identity=directory(path);
    const previous=parents.get(category);
    if(previous&&previous.identity!==identity)throw Error("Workspace category changed. Reopen the workspace.");
    if(!identity)return;
    if(!previous)parents.set(category,{identity,path,tree:initiativeTree(path)});
    return parents.get(category);
  }
  function checkRoot(){
    if(readdirSync(root).some(name=>name.endsWith(".rudi.json")))
      throw Error("Flat plans found. Use a separate workspace root.");
  }
  function ids(valid){
    checkRoot();
    const result=[];
    for(const category of categories.keys()){
      const group=parent(category);
      if(!group)continue;
      for(const entry of readdirSync(group.path,{withFileTypes:true})){
        if(entry.name.startsWith("."))continue;
        if(entry.isSymbolicLink())throw Error("Linked workspace entry.");
        if(entry.isDirectory()&&valid(entry.name)){
          const folder=join(group.path,entry.name);
          if(hosted(folder,entry.name,categories.get(category)))locate(entry.name); // still check duplicate IDs
          else result.push(entry.name);
        }
        else if(entry.isDirectory()&&!entry.name.endsWith(".rudi.json.lock"))
          throw Error("Invalid initiative directory name.");
        else if(entry.name.endsWith(".rudi.json"))throw Error("Unexpected flat file in workspace category.");
      }
    }
    return result;
  }
  function locate(id){
    const name=id+".rudi.json";
    if(inspect(join(root,name))||(directory(join(root,id))&&inspect(join(root,id,"initiative.rudi.json"))))
      throw Error("Duplicate or legacy initiative location. Check the workspace root.");
    let found;
    for(const [category,type] of categories){
      const group=parent(category);
      if(!group)continue;
      const flat=join(group.path,name);
      if(inspect(flat))throw Error("Unexpected flat file in workspace category.");
      if(!directory(join(group.path,id)))continue;
      if(found)throw Error("Duplicate initiative location across categories.");
      found={...group,type,flat};
    }
    return found;
  }
  function selected(id){
    const group=locate(id);
    if(!group)throw Error("No existing initiative. Check the workspace root.");
    if(opened.has(id)&&opened.get(id)!==group.type)throw Error("Initiative category changed. Reopen the workspace.");
    opened.set(id,group.type);
    return group;
  }
  function file(id){
    const group=selected(id);
    return group.tree.file(id,group.flat);
  }
  function lock(id){
    const group=selected(id);
    return group.tree.lock(id,group.flat);
  }
  function verify(id,type){
    if(opened.get(id)!==type)throw Error("Initiative type does not match its category.");
  }
  function create(id,type,raw){
    const category=[...categories.keys()].find(key=>categories.get(key)===type);
    if(!category)throw Error("Unknown initiative type.");
    // One exclusive claim across all categories. A second creator cannot
    // select a different category for this ID while the tree is being built.
    const claim=join(root,id+".rudi.json.lock");
    writeFileSync(claim,"creating",exclusive);
    try{
      if(opened.has(id)||locate(id))throw Error("Initiative already exists or moved.");
      checkRoot();
      for(const key of categories.keys()){
        if(!parent(key)){
          try{mkdirSync(join(root,key),directoryOptions)}
          catch(error){if(error.code!=="EEXIST")throw error}
        }
      }
      const group=parent(category);
      const folder=join(group.path,id),legacy=join(group.path,id+".rudi.json.lock");
      writeFileSync(legacy,"creating",exclusive);
      try{
        if(locate(id))throw Error("Initiative already exists.");
        mkdirSync(folder,directoryOptions);
        const identity=directory(folder);
        for(const area of workspaceAreas)mkdirSync(join(folder,area),directoryOptions);
        writeFileSync(join(folder,"README.md"),"# "+id+"\n\n"+
          "RUDI Workspace keeps the plan in initiative.rudi.json. Use the editor or CLI to update it.\n\n"+
          "Keep source documents in documents/, findings in research/ and outputs in deliverables/. "+
          "Use activity/ for handoffs, reviews and evidence. Files stay private until explicitly shared.\n",exclusive);
        if(locate(id)?.type!==type||directory(folder)!==identity)throw Error("Workspace changed during creation.");
        // Publish last, without replacing any file. On interruption leave the
        // incomplete directory for inspection. It cannot be silently reused.
        writeFileSync(join(folder,"initiative.rudi.json"),raw,exclusive);
      }finally{unlinkSync(legacy)}
    }finally{unlinkSync(claim)}
  }
  return {ids,file,lock,verify,create};
}
