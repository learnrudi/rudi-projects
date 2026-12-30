import {z} from "zod";
import {outreachWrites,outreachReads,editOutreach} from "./outreach.mjs";
import {deliveryStates,editLink,editRecord,enabled} from "../../src/plan.mjs";
import {editDocument,setTaskDocument} from "../../src/workspace-documents.mjs";
import {availableTabs} from "../permissions.mjs";
import {agentDetails,checkAssignment} from "./owner-team.mjs";

const recordId=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const label=z.string().max(600).optional();
export const connections=z.strictObject({connectors:label,sources:label})
  .describe("Private initiative labels only. Empty strings clear labels. No credentials or access grants.");
const title=z.string().trim().min(1).max(120).optional();
const url=z.string().max(4096).optional();
export const documentPatch=z.strictObject({id:recordId.optional(),title,url,type:z.string().max(36).optional(),
  folder:z.string().max(60).optional(),section:z.string().min(1).max(60).optional()});
const text=z.string().max(5000).optional();
const deliverable=z.strictObject({id:recordId.optional(),name:z.string().trim().min(1).max(180).optional(),
  owner:z.string().max(100).optional(),due:z.string().max(10).optional(),criteria:text,notes:text,link:text,
  status:z.enum(deliveryStates).optional()});
const link=z.strictObject({id:recordId.optional(),title,url,description:z.string().max(400).optional()});

export const contentReads=[
  ["initiatives_analytics","Get task status and review quality, deliverable counts and outreach totals for enabled, visible views. Omitted groups are unavailable.",{id:z.uuid()}],
  ["initiatives_connections","Read connector and source labels for one writable RUDI initiative. No provider access.",{id:z.uuid()}],
  ["deliverables_list","Read enabled deliverables. Filter by recordId, query or status. Follow offset to total.",
    {id:z.uuid(),recordId:recordId.optional(),status:z.enum(deliveryStates).optional(),query:z.string().trim().min(1).max(120).optional(),
      limit:z.int().min(1).max(25).optional(),offset:z.int().min(0).max(1000000).optional()}]
];

export function contentEdits(update){
  return [
    ["tasks_document","Link or unlink a Library item by ID. Unlink keeps the item. Repeating a link is safe.",
      {...update,documentId:recordId,taskId:z.string().min(1).max(100),operation:z.enum(["link","unlink"])}],
    ["deliverables_save","Create a deliverable by name or patch by deliverable.id. Use an exact Team owner. No execution.",
      {...update,deliverable}],
    ["initiatives_link","Save a private Overview link with title and URL. Use link.id to patch, remove or move to a zero-based position. No URL is fetched.",
      {...update,link,operation:z.enum(["save","remove","move"]).optional(),position:z.int().min(0).optional()}]
  ];
}
export const contentWrites=contentEdits({}).map(([name])=>name);

// Portal uploads and separate enrollments must never inherit new RUDI authority.
export function nativeContent(key,args){
  return outreachReads.includes(key)||outreachWrites.includes(key)||contentWrites.includes(key)||contentReads.some(([name])=>name===key)||
    key==="documents_save"&&args.document!==undefined||
    key==="projects_documents"&&args.recordId!==undefined||
    key==="projects_team"&&args.memberName!==undefined||
    key==="projects_read"&&args.includeLinks!==undefined||
    args.connections!==undefined||agentDetails.some(k=>Object.hasOwn(args.member??{},k));
}

export const extendedReads={
  projects_documents:["Search Library metadata by taskId, recordId or query. RUDI owners can search title, type, folder and section. No URLs or file contents.",
    {recordId:recordId.optional()}],
  projects_team:["List visible Team profiles. Use memberName for one exact private RUDI owner profile, including agent labels and context. No authority.",
    {memberName:z.string().min(1).max(100).optional()}],
  projects_read:["Read the visible brief and views. Set includeLinks for private Overview links on a writable RUDI initiative.",
    {includeLinks:z.boolean().optional()}]
};

export function contentReceipt({documentId,linkId,deliverableId,recordId}){
  return {documentId,linkId,deliverableId,recordId};
}

export function hasOutputs(plan,tabs){
  return enabled(plan,"deliverables")&&tabs.includes("deliverables");
}

// Only replace the validated target. Hosted files are listed by digest and
// unknown fields on other rows must survive an edit from an older client.
function patchRow(rows,checked,id){
  const item=id?checked.find(row=>row.id===id):checked.at(-1);
  return id?rows.map(row=>row.id===id?{...row,...item}:row):[...rows,item];
}

function libraryEdit(plan,args){
  if(!availableTabs(plan).includes("library"))throw Error("Library unavailable.");
  if(!args.document){
    const next=setTaskDocument(plan,args,true);
    if(next!==plan){
      if(next.library.taskLinks)plan.library.taskLinks=next.library.taskLinks;
      else delete plan.library.taskLinks;
    }
    return {documentId:args.documentId,taskId:args.taskId};
  }
  const {id}=args.document;
  const {library}=editDocument(plan,args.document,true);
  const current=plan.library??{folders:[],items:[]};
  const items=patchRow(current.items,library.items,id);
  if(id){
    const target=items.find(row=>row.id===id);
    const checked=library.items.find(row=>row.id===id);
    for(const key of ["section","type"])if(!(key in checked))delete target[key];
  }
  plan.library={...current,items};
  return {documentId:id??items.at(-1).id};
}

function outputEdit(plan,{deliverable}){
  if(!hasOutputs(plan,availableTabs(plan)))throw Error("Deliverables unavailable.");
  if(deliverable.id&&Object.keys(deliverable).length===1)throw Error("Missing changes.");
  checkAssignment(plan.team,deliverable.owner?.trim());
  if(deliverable.link){
    const address=new URL(deliverable.link);
    if(address.username||address.password)throw Error("Use a link without credentials.");
  }
  plan.deliverables??=[];
  const checked=editRecord({...plan,library:undefined},"deliverable",deliverable);
  plan.deliverables=patchRow(plan.deliverables,checked.deliverables,deliverable.id);
  return {deliverableId:deliverable.id??plan.deliverables.at(-1).id};
}

function overviewEdit(plan,{link,operation="save",position}){
  const onlyId=link.id&&Object.keys(link).length===1;
  if(operation==="save"?onlyId:!onlyId)throw Error("Check link fields.");
  const checked=editLink({...plan,library:undefined},link,operation,position);
  const prior=new Map(plan.links?.map(row=>[row.id,row]));
  plan.links=(checked.links??[]).map(row=>({...prior.get(row.id),...row}));
  return {linkId:link.id??plan.links.at(-1).id};
}

export function changeContent(name,plan,args){
  if(outreachWrites.includes(name))return editOutreach(plan,name,args);
  const edit={documents_save:libraryEdit,tasks_document:libraryEdit,deliverables_save:outputEdit,initiatives_link:overviewEdit}[name];
  if(!edit)return;
  const result=edit(plan,args);
  return {...result,document:JSON.stringify(plan)};
}
