import {checksum,fileKey,maxRow} from "./storage.mjs";
import {appendEvents} from "./activity.mjs";
import {audit} from "./invitations.mjs";

const keyFor=(slug,id,digest)=>"projects/"+slug+"/runs/"+id+"/"+digest;
async function checked(bucket,key,digest,size){
  const file=await bucket.get(key);
  if(!file||file.size!==size||size>1048576)throw Error("Missing or incomplete request file.");
  const data=new Uint8Array(await file.arrayBuffer());
  if(await checksum(data)!==digest)throw Error("Invalid request file.");
  return data;
}
export async function saveAttachment(bucket,slug,id,{base64,filename,size}){
  const bytes=Uint8Array.from(atob(base64),ch=>ch.charCodeAt(0));
  const digest=await checksum(bytes);
  const key=keyFor(slug,id,digest);
  await bucket.put(key,bytes);
  await checked(bucket,key,digest,size);
  return {filename,size,digest};
}
export async function readAttachment(bucket,slug,id,file){
  const bytes=await checked(bucket,keyFor(slug,id,file.digest),file.digest,file.size);
  let text="";
  for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return {...file,base64:btoa(text)};
}

// A new Project and its owner are published in the same D1 batch as the
// immutable promotion receipt. Only that exact guarded insert can create it.
export async function projectBatch(db,actor,stmt,run,receipt){
  const {sourceSlug,files,create,key}=receipt;
  const {slug}=run.project,revision=crypto.randomUUID();
  const document=JSON.stringify(create);
  if(new TextEncoder().encode(document).length>maxRow)return {error:"Project too large."};
  for(const {digest,storedBytes} of create.library.items){
    const bytes=await checked(files,keyFor(sourceSlug,run.id,digest),digest,storedBytes);
    await files.put(fileKey(slug,digest),bytes);
    await checked(files,fileKey(slug,digest),digest,storedBytes);
  }
  const event=appendEvents(slug,revision,[{key:"promote:"+key,details:{kind:"create",source:"Operation"}}]);
  const [saved,created]=await db.batch([stmt,
    db.prepare("INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at) "+
      "SELECT ?,'rudi-online',?,?,1,?,? WHERE changes()=1 RETURNING slug").bind(slug,revision,document,actor.sub,new Date().toISOString()),
    db.prepare("INSERT INTO members(project,email,role,enabled) SELECT slug,?,'owner',1 FROM projects WHERE slug=? AND revision=?")
      .bind(actor.email,slug,revision),
    audit(db,slug,actor,"create",null),db.prepare(event.sql).bind(...event.params)]);
  if(!saved.results.length||created.results[0]?.slug!==slug)return {error:"Run changed before promotion."};
  return null;
}
