// Immutable content references in the target revision are the allowlist.
// Never infer a replacement from a filename, and never purge unreferenced files.
import {checksum,fileKey} from "./storage.mjs";
import {relationshipInventory} from "./relationships-inventory.mjs";

export async function inventory(query){
  const plans=await query("SELECT slug,revision,document FROM projects ORDER BY slug");
  if(!plans.length)throw Error("Missing recovery projects");
  const projects=[],files=new Map();
  for(const {slug,revision,document} of plans){
    if(!/^[a-z0-9-]+$/.test(slug)||!revision)throw Error("Unidentified project");
    projects.push({slug,revision,hash:await checksum(new TextEncoder().encode(document))});
    for(const item of JSON.parse(document).library?.items??[]){
      if(!item.filename)continue;
      const key=fileKey(slug,item.digest);
      if(item.storedBytes!==undefined&&(!Number.isSafeInteger(item.storedBytes)||item.storedBytes<=0))
        throw Error("Invalid file size");
      const prior=files.get(key);
      if(prior?.size&&item.storedBytes&&prior.size!==item.storedBytes)throw Error("Inconsistent file size");
      files.set(key,{key,digest:item.digest,size:item.storedBytes??prior?.size??null});
    }
  }
  const tables=await query("SELECT name FROM sqlite_schema WHERE type='table' AND name='operation_records'");
  const records=[];
  if(tables.length){
    const rows=await query("SELECT * FROM operation_records ORDER BY project,record,version");
    for(const row of rows){
      const {project,record,document}=row;
      if(!projects.some(p=>p.slug===project)||!/^[a-f0-9-]{36}$/.test(record))throw Error("Unknown operation reference");
      records.push(await checksum(new TextEncoder().encode(JSON.stringify(row))));
      if(row.kind!=="run")continue;
      for(const {digest,file} of JSON.parse(document).steps){
        if(file){
          if(!/^[a-f0-9]{64}$/.test(file.digest)||!Number.isSafeInteger(file.size)||file.size<1||file.size>1048576)
            throw Error("Invalid request file reference");
          const key="projects/"+project+"/runs/"+record+"/"+file.digest;
          files.set(key,{key,digest:file.digest,size:file.size});
        }
        if(digest===undefined)continue;
        if(!/^[a-f0-9]{64}$/.test(digest))throw Error("Invalid result reference");
        const key="projects/"+project+"/runs/"+record+"/"+digest;
        files.set(key,{key,digest,size:null});
      }
    }
  }
  const setup=await query("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('workspace_setups','workspace_support') ORDER BY name");
  for(const {name} of setup){
    const sql=name==="workspace_setups"?"SELECT * FROM workspace_setups ORDER BY organization,owner,request_key":
      "SELECT * FROM workspace_support ORDER BY project,operation";
    for(const row of await query(sql))records.push(await checksum(new TextEncoder().encode(JSON.stringify([name,row]))));
  }
  const relationships=await relationshipInventory(query);
  return {projects,files:[...files.values()],...(records.length?{records}:{}),
    ...(relationships.boundary?{relationships}:{})};
}

const archive=file=>"recovery/v1/files/"+file.digest;
async function matches(bytes,file){
  return bytes instanceof Uint8Array&&(!file.size||bytes.length===file.size)&&await checksum(bytes)===file.digest;
}
async function verifiedCopy(read,file){
  const bytes=await read(archive(file));
  if(!await matches(bytes,file))throw Error("Missing or corrupt independent copy");
  return bytes;
}

export async function archiveFiles({read,put},files){
  for(const file of files){
    const bytes=await read(file.key);
    if(!await matches(bytes,file))throw Error("Cannot checkpoint a missing or damaged file");
    if(!await read(archive(file)))await put(archive(file),bytes);
    await verifiedCopy(read,file);
  }
}

export async function verifyFiles({read,put},files,repair=false){
  let repaired=0,bytes=0;
  for(const file of files){
    let data=await read(file.key);
    if(!await matches(data,file)){
      if(!repair)throw Error("Restored file failed verification");
      await put(file.key,await verifiedCopy(read,file));
      data=await read(file.key);
      if(!await matches(data,file))throw Error("Repaired file failed verification");
      repaired++;
    }
    bytes+=data.length;
  }
  return {files:files.length,bytes,repaired};
}
