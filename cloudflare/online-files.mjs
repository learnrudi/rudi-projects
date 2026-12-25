import {libraryFileLimit,libraryLimit,onlineFileLimit,onlinePlanLimit} from "../src/plan.mjs";
import {fileKey,readFileBytes,several,smallFiles} from "./storage.mjs";

function matches(object,size,digest){
  const sum=object?.checksums?.sha256;
  return object?.size===size&&sum&&
    Array.from(new Uint8Array(sum),b=>b.toString(16).padStart(2,"0")).join("")===digest;
}

// Stage immutable bytes in the authorized project's private prefix. Uploading
// does not publish a document. The regular revision-checked plan save does.
export async function uploadFile(request,env,actor,slug){
  if(actor.email!==env.WORKSPACE_OWNER)return 403;
  const size=Number(request.headers.get("content-length"));
  if(!request.body||!Number.isSafeInteger(size)||size<=0||size>onlineFileLimit)return 413;
  const digest=request.headers.get("X-File-SHA256");
  if(!digest||!/^[0-9a-f]{64}$/.test(digest))return 400;
  const saved=await env.DB.prepare(`SELECT p.revision,p.document FROM projects p JOIN members m ON m.project=p.slug
    WHERE p.active=1 AND p.client='rudi-online' AND p.slug=? AND m.email=? AND m.role='owner' AND m.enabled=1`)
    .bind(slug,actor.email).first();
  if(!saved)return 403;
  if(saved.revision!==request.headers.get("X-Plan-Revision"))return 409;
  const items=JSON.parse(saved.document).library?.items??[];
  if(items.reduce((sum,file)=>sum+(file.storedBytes??0),size)>onlinePlanLimit)return 413;
  const key=fileKey(slug,digest);
  const existing=await env.FILES.head(key);
  if(existing)return matches(existing,size,digest)?204:409;
  // R2 verifies the checksum against the byte stream before committing it.
  const result=await env.FILES.put(key,request.body,{sha256:digest});
  return matches(result,size,digest)?204:503;
}

// Plan JSON is untrusted. Only accept new references to verified objects in
// this plan. Unrelated edits never fetch the bytes or enumerate the bucket.
export async function verifyNewFiles(bucket,project,document){
  const old=new Map((JSON.parse(project.document).library?.items??[]).map(item=>[item.id,item]));
  for(const file of JSON.parse(document).library?.items??[]){
    if(!file.storedBytes)continue;
    const previous=old.get(file.id);
    if(previous?.digest===file.digest&&previous.storedBytes===file.storedBytes)continue;
    const object=await bucket.head(fileKey(project.slug,file.digest));
    if(!matches(object,file.storedBytes,file.digest))return false;
  }
  return true;
}

// A page sends small files back by digest. The files already saved need no check. Anything else must
// arrive with its bytes or already be in this plan's private prefix, such as a removal being undone.
// The total has to fit a portable copy.
export async function verifySmallFiles(bucket,project,{document,files}){
  const key=({id,digest})=>id+" "+digest;
  const saved=new Set(smallFiles(project.document).map(key));
  const listed=smallFiles(document);
  const added=listed.filter(file=>!saved.has(key(file)));
  if(!added.length)return true;
  const sizes=new Map(Array.from(files,([path,bytes])=>[path.split("/").at(-1),bytes.length]));
  const unknown=[...new Set(listed.map(file=>file.digest))].filter(digest=>!sizes.has(digest));
  await several(unknown,async digest=>{
    const object=await bucket.head(fileKey(project.slug,digest));
    if(object?.size<=libraryFileLimit&&matches(object,object.size,digest))sizes.set(digest,object.size);
  });
  return added.every(file=>sizes.has(file.digest))&&
    listed.reduce((sum,file)=>sum+(sizes.get(file.digest)??0),0)<=libraryLimit;
}

export async function downloadBody(bucket,slug,file){
  if(!file.storedBytes)return readFileBytes(bucket,slug,file.digest);
  const object=await bucket.get(fileKey(slug,file.digest));
  if(!matches(object,file.storedBytes,file.digest))return null;
  return object.body;
}

export function attachment(body,filename,headers){
  const name=encodeURIComponent(filename).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16));
  return new Response(body,{headers:{...headers,"Content-Type":"application/octet-stream",
    "Content-Disposition":"attachment; filename*=UTF-8''"+name}});
}
