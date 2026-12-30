import {validatePlan} from "../src/plan.mjs";

export const maxBody=4_100_000;
export const maxRow=1_800_000;
const encoder=new TextEncoder();
class PlanSizeError extends Error {}
export function invalidPlan(error,reply){
  if(!(error instanceof PlanSizeError))return reply(400);
  return reply(413,JSON.stringify({reason:error.message}),"application/json");
}
export function savedPlan(response,document){
  if(encoder.encode(document).length>=maxRow*0.9)response.headers.set("X-Workspace-Size","near-limit");
  return response;
}

export async function checksum(bytes){
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}

export function fileKey(slug,digest){
  if(!/^[a-f0-9]{64}$/.test(digest))throw Error("Invalid file reference");
  return "projects/"+slug+"/files/"+digest;
}

// A snapshot carries new files as bytes. D1 stores metadata and immutable object references.
// With `listed`, a save can also list files by digest. Check those with verifySmallFiles.
export async function decompose(input,slug,expectedType="project",online=false,listed=false){
  if(input?.automation!==undefined)throw Error("Portable workflows require a separate import.");
  const plan=validatePlan(input,listed);
  if(plan.type!==expectedType)throw Error("Unsupported project or size");
  if(encoder.encode(JSON.stringify(plan)).length>maxBody-256)throw new PlanSizeError("body");
  const files=new Map();
  for(const item of plan.library?.items??[]){
    if(!item.filename)continue;
    if(item.storedBytes){
      if(!online)throw Error("Online files belong to the original workspace");
      continue;
    }
    if(item.data===undefined)continue;
    const bytes=Uint8Array.from(atob(item.data),char=>char.charCodeAt(0));
    item.digest=await checksum(bytes);
    files.set(fileKey(slug,item.digest),bytes);
    delete item.data;
  }
  const document=JSON.stringify(plan);
  if(encoder.encode(document).length>maxRow)throw new PlanSizeError("metadata");
  return {document,files};
}

export async function readFileBytes(bucket,slug,digest){
  const object=await bucket.get(fileKey(slug,digest));
  if(!object||object.size>1048576)throw Error("Missing file");
  const bytes=new Uint8Array(await object.arrayBuffer());
  if(await checksum(bytes)!==digest)throw Error("File integrity check failed");
  return bytes;
}

export const smallFiles=document=>(JSON.parse(document).library?.items??[]).filter(item=>item.filename&&!item.storedBytes);

// A Worker can wait on six connections at a time.
const readsAtOnce=6;
export async function several(items,work){
  let next=0;
  async function run(){
    while(next<items.length)await work(items[next++]).catch(error=>{
      next=items.length;
      throw error;
    });
  }
  await Promise.all(Array.from({length:readsAtOnce},run));
}

async function readData(bucket,slug,digest){
  const bytes=await readFileBytes(bucket,slug,digest);
  let raw="";
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}

export async function hydrate(bucket,slug,document){
  const plan=JSON.parse(document);
  const files=(plan.library?.items??[]).filter(item=>item.filename&&!item.storedBytes);
  await several(files,async item=>{
    item.data=await readData(bucket,slug,item.digest);
    delete item.digest;
  });
  return validatePlan(plan);
}

// Contents for a portable copy. One missing file must not hold back the others.
export async function readSmallFiles(bucket,slug,document){
  const files=[],missing=[];
  const items=smallFiles(document);
  await several(items,async({id,digest})=>{
    const data=await readData(bucket,slug,digest).catch(()=>null);
    if(data===null)missing.push(id);
    else files.push({id,digest,data});
  });
  const order=items.map(item=>item.id);
  return {files:files.sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id)),missing};
}

export async function storeFiles(bucket,files){
  for(const [key,bytes] of files){
    const existing=await bucket.head(key);
    if(!existing)await bucket.put(key,bytes,{sha256:key.split("/").at(-1)});
  }
}
