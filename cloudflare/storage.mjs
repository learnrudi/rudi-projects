import {validatePlan} from "../src/plan.mjs";

export const maxBody=4_100_000;
export const maxRow=1_800_000;
const encoder=new TextEncoder();

export async function checksum(bytes){
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}

export function fileKey(slug,digest){
  if(!/^[a-f0-9]{64}$/.test(digest))throw Error("Invalid file reference");
  return "projects/"+slug+"/files/"+digest;
}

// The editable snapshot contains bytes. D1 stores metadata and immutable object references.
export async function decompose(input,slug,expectedType="project",online=false){
  const plan=validatePlan(input);
  if(plan.type!==expectedType||encoder.encode(JSON.stringify(plan)).length>maxBody-256)
    throw Error("Unsupported project or size");
  const files=new Map();
  for(const item of plan.library?.items??[]){
    if(!item.filename)continue;
    if(item.storedBytes){
      if(!online)throw Error("Online files belong to the original workspace");
      continue;
    }
    const bytes=Uint8Array.from(atob(item.data),char=>char.charCodeAt(0));
    item.digest=await checksum(bytes);
    files.set(fileKey(slug,item.digest),bytes);
    delete item.data;
  }
  const document=JSON.stringify(plan);
  if(encoder.encode(document).length>maxRow)throw Error("Project metadata is too large");
  return {document,files};
}

export async function readFileBytes(bucket,slug,digest){
  const object=await bucket.get(fileKey(slug,digest));
  if(!object||object.size>1048576)throw Error("Missing file");
  const bytes=new Uint8Array(await object.arrayBuffer());
  if(await checksum(bytes)!==digest)throw Error("File integrity check failed");
  return bytes;
}

// A Worker can wait on six connections at a time.
const readsAtOnce=6;

export async function hydrate(bucket,slug,document){
  const plan=JSON.parse(document);
  const files=(plan.library?.items??[]).filter(item=>item.filename&&!item.storedBytes);
  let next=0;
  async function load(){
    while(next<files.length){
      const item=files[next++];
      const bytes=await readFileBytes(bucket,slug,item.digest).catch(error=>{
        next=files.length;
        throw error;
      });
      let raw="";
      for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
      item.data=btoa(raw);
      delete item.digest;
    }
  }
  await Promise.all(Array.from({length:readsAtOnce},load));
  return validatePlan(plan);
}

export async function storeFiles(bucket,files){
  for(const [key,bytes] of files){
    const existing=await bucket.head(key);
    if(!existing)await bucket.put(key,bytes,{sha256:key.split("/").at(-1)});
  }
}
