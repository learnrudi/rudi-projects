import {z} from "zod";
import {validatePlan,libraryLimit,libraryFileLimit} from "../../src/plan.mjs";
import {documentPatch} from "./owner-content.mjs";
import {checksum,fileKey,readFileBytes,several} from "../storage.mjs";

const encoder=new TextEncoder();
const id=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const fileBodyLimit=1_450_000;

export function registerDocuments(register,route,writer){
  register("documents_save","In RUDI provide only document to add an HTTPS link or patch Library metadata by document.id. Use tasks_document for attachments. Owner-enabled portals only. Supply filename and either text (.txt, .md, .csv) or standard base64 (up to 1 MiB). Optional documentId replaces that file and retains the previous bytes. To link an existing document, pass only documentId and taskId with the required fields. Never publishes a file.",{
    organization:writer?z.union([z.literal("rudi"),z.uuid()]):z.literal("rudi"),document:documentPatch.optional(),id:z.uuid(),revision:z.string().min(1).max(100),
    requestId:z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/),preview:z.boolean().optional(),
    documentId:id.optional(),taskId:z.string().min(1).max(100).optional(),
    filename:z.string().min(1).max(180).optional(),title:z.string().min(1).max(120).optional(),
    text:z.string().min(1).max(libraryFileLimit).optional(),
    base64:z.string().min(4).max(4*Math.ceil(libraryFileLimit/3)).optional(),
    sha256:z.string().regex(/^[0-9a-f]{64}$/).optional()
  },false,args=>route("documents_save",args,true));
}

function fileBytes({text,base64,filename}){
  if(!filename||filename!==filename.trim()||(text===undefined)===(base64===undefined))
    throw Error("Supply a filename and exactly one file encoding.");
  if(text!==undefined){
    if(!/\.(txt|md|csv)$/i.test(filename))throw Error("Expected a text document.");
    return encoder.encode(text);
  }
  const decoded=atob(base64);
  if(btoa(decoded)!==base64)throw Error("Expected standard base64.");
  return Uint8Array.from(decoded,c=>c.charCodeAt(0));
}

// The portal editor hydrates the whole portable Library on open. Count
// existing objects as well as the candidate before staging a single byte.
async function checkBudget(bucket,slug,items,replace,bytes){
  let total=bytes;
  await several(items.filter(x=>x.filename&&x!==replace),async item=>{
    const head=await bucket.head(fileKey(slug,item.digest));
    if(!head||head.size>libraryFileLimit||item.storedBytes)throw Error("Check existing files.");
    total+=head.size;
  });
  if(total>libraryLimit)throw Error("Portal Library exceeds its portable limit.");
}

async function stageFile(bucket,slug,digest,bytes){
  const key=fileKey(slug,digest);
  if(!await bucket.head(key))
    await bucket.put(key,bytes,{sha256:digest,onlyIf:{etagDoesNotMatch:"*"}});
  // A concurrent identical upload can win. Verify the actual bytes in either case.
  await readFileBytes(bucket,slug,digest);
}

export async function prepareDocument(bucket,row,args){
  const plan=JSON.parse(row.document);
  const library=plan.library??{items:[],folders:[]};
  const item=library.items.find(d=>d.id===args.documentId);
  if(args.documentId&&!item)throw Error("Unknown document.");
  const documentId=item?.id??crypto.randomUUID();
  const taskId=args.taskId;
  const links=[...library.taskLinks??[]];
  const linked=links.some(l=>l.taskId===taskId&&l.documentId===documentId);
  if(taskId&&!linked)links.push({taskId,documentId});
  const next={...library,items:[...library.items]};
  if(links.length)next.taskLinks=links;
  const result={documentId,taskId};
  if(args.text!==undefined||args.base64!==undefined){
    if(item&&(item.url||item.storedBytes))throw Error("Choose a portal file.");
    const bytes=fileBytes(args);
    if(!bytes.length||bytes.length>libraryFileLimit)throw Error("Invalid file size.");
    const digest=await checksum(bytes);
    if(args.sha256&&args.sha256!==digest)throw Error("File digest differs.");
    const file={...item,id:documentId,filename:args.filename,title:args.title??item?.title??args.filename,digest};
    if(item)next.items[next.items.indexOf(item)]=file;
    else next.items.push(file);
    await checkBudget(bucket,row.slug,library.items,item,bytes.length);
    Object.assign(result,{digest,previousDigest:item?.digest,bytes:bytes.length,
      stage:()=>stageFile(bucket,row.slug,digest,bytes)});
  }else if(!item||!taskId||linked||args.filename||args.title||args.sha256)throw Error("Expected a new task link.");
  const updated={...plan,library:next};
  validatePlan(updated,true);
  return {...result,document:JSON.stringify(updated)};
}
