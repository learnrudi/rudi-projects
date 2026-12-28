import {randomUUID} from "node:crypto";
import {validatePlan,withTaskLinks} from "./plan.mjs";

// Local tools expose relationships and display metadata only. Never include
// file payloads, digests, filenames, external URLs or a host path in replies.
function describe(item,links){
  const {id,title,type,folder,section}=item;
  return {id,title,type,folder,section,kind:item.url?"link":"file",taskIds:links.get(id)??[]};
}

function taskLinks(library){
  const byDocument=new Map();
  for(const {taskId,documentId} of library.taskLinks??[]){
    if(!byDocument.has(documentId))byDocument.set(documentId,[]);
    byDocument.get(documentId).push(taskId);
  }
  return byDocument;
}

function checkTask(plan,id){
  if(!plan.tasks.some(t=>t.id===id))throw Error("Unknown task ID.");
}

export function documents(plan,{recordId,query,taskId,offset=0,limit=10}){
  if(taskId!==undefined)checkTask(plan,taskId);
  const library=plan.library??{items:[],folders:[]};
  const links=taskLinks(library);
  const needle=query?.toLowerCase();
  const found=library.items.filter(item=>{
    if(recordId!==undefined&&item.id!==recordId)return false;
    if(taskId!==undefined&&!links.get(item.id)?.includes(taskId))return false;
    return !needle||[item.title,item.type,item.folder,item.section].join(" ").toLowerCase().includes(needle);
  });
  return {total:found.length,offset,items:found.slice(offset,offset+limit).map(item=>describe(item,links))};
}

export function editDocument(plan,patch){
  const library=plan.library??{items:[],folders:[]};
  const items=library.items.slice();
  if(patch.id===undefined){
    if(!patch.title||!patch.url)throw Error("Supply a title and an HTTPS link.");
    items.push({...patch,id:randomUUID()});
  }else{
    const index=items.findIndex(item=>item.id===patch.id);
    if(index<0)throw Error("Unknown document ID.");
    if(Object.keys(patch).length===1)throw Error("Supply a document change.");
    const item={...items[index],...patch};
    if(patch.folder!==undefined&&patch.section!==undefined)throw Error("Choose a folder or a section.");
    if(patch.folder!==undefined)delete item.section;
    if(patch.section!==undefined)item.folder="";
    items[index]=item;
  }
  return validatePlan({...plan,library:{...library,items}});
}

export function setTaskDocument(plan,{taskId,documentId,operation}){
  checkTask(plan,taskId);
  const library=plan.library;
  if(!library?.items.some(item=>item.id===documentId))throw Error("Unknown document ID.");
  if(!["link","unlink"].includes(operation))throw Error("Choose link or unlink.");
  const current=library.taskLinks??[];
  const match=link=>link.taskId===taskId&&link.documentId===documentId;
  if(current.some(match)===(operation==="link"))return plan;
  const links=operation==="link"?[...current,{taskId,documentId}]:current.filter(link=>!match(link));
  return validatePlan({...plan,library:withTaskLinks(library,links)});
}

export function documentReceipt(plan,args){
  const id=args.documentId??args.document?.id??plan.library.items.at(-1).id;
  return documents(plan,{recordId:id}).items[0];
}
