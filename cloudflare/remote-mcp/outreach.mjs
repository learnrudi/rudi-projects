import {z} from "zod";
import {editRecord,enabled,recordFields,stages} from "../../src/plan.mjs";
import {availableTabs} from "../permissions.mjs";
import {checkAssignment} from "./owner-team.mjs";

const recordId=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const stage=z.enum(stages);
const text=z.string().max(5000);
const date=z.union([z.iso.date(),z.literal("")]);
const fields=type=>Object.fromEntries(recordFields[type].map(k=>[k,text.optional()]));
const prospect=z.strictObject({...fields("prospect"),id:recordId.optional(),stage:stage.optional(),followUp:date.optional()});
const sequence=z.strictObject({...fields("sequence"),id:recordId.optional(),prospectId:z.union([recordId,z.literal("")]).optional()});
const scope={organization:z.union([z.literal("rudi"),z.uuid()]),id:z.uuid()};
const page={...scope,offset:z.int().min(0).max(1000000).optional(),limit:z.int().min(1).max(25).optional(),
  recordId:recordId.optional(),query:z.string().trim().min(1).max(180).optional()};
const contacts={...page,wave:z.string().max(180).optional(),stage:stage.optional()};
const edit={...scope,revision:z.string().min(1).max(100),requestId:z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/),
  preview:z.boolean().optional().describe("Validate without saving. Reuse the exact request ID and payload on retry.")};
const reads=[
  ["outreach_prospects","List prospects by wave, stage or query. Use recordId for private contact details.",contacts],
  ["outreach_sequences","List draft sequences by prospectId or query. Use recordId for message text. Never sends.",{...page,prospectId:recordId.optional()}],
  ["outreach_pipeline","Count visible stages and page through matching prospects. Use outreach_move to record a change.",contacts]
];
const writes=[
  ["outreach_prospect","Create with name and company or patch by prospect.id. Priority is text from 0 to 100. Use exact Team names. Never contacts anyone.",{...edit,prospect}],
  ["outreach_sequence","Save a draft with a name and at least one message or patch by sequence.id. Optional prospectId links an existing prospect. Never sends.",{...edit,sequence}],
  ["outreach_move","Record a pipeline stage and optional next action or follow-up date. No sending or scheduling.",{...edit,prospectId:recordId,stage,nextAction:text.optional(),followUp:date.optional()}]
];
export const outreachReads=reads.map(([name])=>name);
export const outreachWrites=writes.map(([name])=>name);

export function registerOutreach(register,route){
  for(const [name,help,schema] of [...reads,...writes]){
    const write=outreachWrites.includes(name);
    register(name,"RUDI owner with outreach enabled or separately enrolled campaign owner. "+help,schema,!write,args=>route(name,args,write));
  }
}

const tabs={outreach_prospects:"prospects",outreach_prospect:"prospects",outreach_sequences:"sequences",
  outreach_sequence:"sequences",outreach_pipeline:"pipeline",outreach_move:"pipeline"};
export function outreachViews(plan){
  if(!enabled(plan,"outreach"))return [];
  const visible=availableTabs(plan);
  return ["prospects","sequences","pipeline"].filter(key=>visible.includes(key));
}
export function allowedOutreach(plan,name){
  return Object.hasOwn(tabs,name)&&outreachViews(plan).includes(tabs[name]);
}
const summary={
  prospects:["name","company","wave","stage","owner","priority","followUp","nextAction"],
  sequences:["name","prospectId"],
  pipeline:["name","company","wave","stage","owner","followUp","nextAction"]
};

export function readOutreach(plan,name,args,linkedSearch=false){
  if(!outreachReads.includes(name)||!allowedOutreach(plan,name))return;
  const {recordId,query,limit=10,offset=0}=args;
  const tab=tabs[name],kind=tab==="sequences"?"sequence":"prospect";
  const showLink=outreachViews(plan).some(t=>t!=="sequences");
  if(args.prospectId&&!showLink)return;
  const keys=(recordId&&tab!=="pipeline"?recordFields[kind]:summary[tab]).filter(k=>k!=="prospectId"||showLink);
  // Only a visible prospect view permits matching a draft by its contact.
  const people=linkedSearch&&showLink&&kind==="sequence"&&query?
    new Map((plan.prospects??[]).map(p=>[p.id,[p.name,p.company]])):null;
  const matches=value=>value?.toLowerCase().includes(query.toLowerCase());
  const rows=(plan[kind+"s"]??[]).filter(row=>
    (!recordId||row.id===recordId)&&["stage","wave","prospectId"].every(k=>args[k]===undefined||row[k]===args[k])&&
    (!query||keys.some(k=>matches(row[k]))||people?.get(row.prospectId)?.some(matches)));
  const items=rows.slice(offset,offset+limit).map(row=>Object.fromEntries(["id",...keys]
    .filter(k=>typeof row[k]==="string").map(k=>[k,row[k]])));
  const nextOffset=offset+items.length;
  const result={total:rows.length,offset,nextOffset:nextOffset<rows.length?nextOffset:null,items};
  if(tab==="pipeline")result.stageCounts=Object.fromEntries(stages.map(s=>[s,rows.filter(row=>row.stage===s).length]));
  return result;
}

export function editOutreach(plan,name,args){
  if(!outreachWrites.includes(name)||!allowedOutreach(plan,name))throw Error("Unavailable view.");
  const type=name==="outreach_sequence"?"sequence":"prospect";
  const {prospectId,stage,nextAction,followUp}=args;
  const patch=name==="outreach_move"?{id:prospectId,stage,
    ...(nextAction!==undefined?{nextAction}:{}),...(followUp!==undefined?{followUp}:{})}:args[type];
  if(!Object.keys(patch).some(k=>k!=="id"))throw Error("Empty edit.");
  const visible=outreachViews(plan);
  if(patch.prospectId!==undefined&&!visible.some(t=>t!=="sequences"))throw Error("Hidden prospect.");
  if(patch.stage!==undefined&&!visible.includes("pipeline"))throw Error("Hidden pipeline.");
  checkAssignment(plan.team,patch.owner?.trim());
  for(const value of [patch.profile,patch.jobUrl]){
    if(!value?.trim())continue;
    const url=new URL(value);
    if(url.username||url.password)throw Error("Private URL.");
  }
  const key=type+"s",rows=plan[key]??[];
  const checked=editRecord({...plan,library:undefined,[key]:rows},type,patch)[key];
  const saved=patch.id?checked.find(row=>row.id===patch.id):checked.at(-1);
  const updated=patch.id?rows.map(row=>row.id===patch.id?{...row,...saved}:row):[...rows,saved];
  return {document:JSON.stringify({...plan,[key]:updated}),recordId:saved.id,
    fields:Object.keys(patch).filter(k=>k!=="id"),collection:key};
}
