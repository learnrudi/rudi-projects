import {appendEvents} from "../activity.mjs";
import {lifecycleColumn} from "../initiative-status.mjs";
import {scope} from "./owner-scope.mjs";
import {reviewContext,digest,unique,normalized,Conflict,requireSetup,bounded,units} from "./workforce-review.mjs";
import {identities,buildTeam,bindProfiles} from "./workforce-team.mjs";
import {prepareWork} from "./workforce-work.mjs";
import {prepareFlows} from "./workforce-flows.mjs";

const unavailable="Workspace access or revision changed. Check this destination and preview again.";
const conflict="This request ID belongs to a different review. Reconcile the saved setup first.";
const active="SELECT p.slug,p.revision,i.plan_uuid AS id,"+lifecycleColumn+scope;

async function selectItems(ctx){
  const {proposal}=ctx.args;
  const options=unique(proposal.initiatives,i=>i.key);
  const selected=unique(proposal.selected,key=>key);
  const items=[];
  for(const key of selected.keys()){
    const spec=options.get(key);
    requireSetup(spec,"Unknown selection. Review the proposed initiative keys.");
    const row=spec.id?await ctx.db.prepare("SELECT p.document,p.slug,p.revision,"+lifecycleColumn+scope+" AND i.plan_uuid=?")
      .bind(ctx.email,spec.id).first():null;
    requireSetup(spec.id?row&&row.revision===spec.revision&&!["Paused","Archived"].includes(row.lifecycle):!spec.revision,unavailable);
    const before=row?JSON.parse(row.document):null;
    const type=spec.type==="operation"?"role":"project";
    requireSetup(!before||(before.type??"project")===type,"Choose the existing initiative type.");
    if(spec.referenceOnly)requireSetup(before&&before.name===spec.name&&before.month===spec.month&&
      Object.keys(spec).every(k=>["key","id","revision","type","name","month","referenceOnly"].includes(k)),
      "Reference an existing source with its current ID, revision, name, type and month only.");
    if(row){
      ctx.guard("EXISTS(SELECT 1 FROM ("+active+" AND i.plan_uuid=? AND p.revision=?) WHERE coalesce(lifecycle,'Automatic') NOT IN ('Paused','Archived'))",ctx.email,spec.id,spec.revision);
      const invalid="SELECT 1 FROM project_signin_links l JOIN projects p ON p.slug=l.project WHERE l.project=? AND NOT EXISTS(SELECT 1 FROM json_each(p.document,'$.team') t WHERE t.value->>'$.type'='human' AND t.value->>'$.name'=l.member)";
      ctx.guard("NOT EXISTS("+invalid+")",row.slug);
    }
    const names=await ctx.observe("SELECT json_group_array(json_array(i.plan_uuid,p.document->>'$.name')) AS value"+scope+" AND coalesce(p.document->>'$.type','project')=?",ctx.email,type);
    requireSetup(!names.some(([id,name])=>id!==spec.id&&normalized(name)===normalized(spec.name)),
      "An initiative with this name exists. Review its purpose and select an exact ID and revision to extend it.");
    const slug=row?.slug??"w-"+await digest(["setup",ctx.organization,ctx.email,type,normalized(spec.name)]);
    const gaps=new Set(spec.gaps??[]);
    for(const name of spec.uploads??[])gaps.add("Upload in the web Library: "+name);
    items.push({spec,slug,id:spec.id,before,gaps,revision:spec.referenceOnly?spec.revision:crypto.randomUUID()});
  }
  unique(items,item=>item.slug);
  unique(items,item=>item.spec.type+"/"+normalized(item.spec.name));
  return {items,deferred:[...options.keys()].filter(key=>!selected.has(key))};
}

function storeInitiative(ctx,item){
  const {slug,plan,id,revision}=item;
  const {actor,email,stamp,write}=ctx;
  const document=bounded(plan);
  if(id)write("UPDATE projects SET revision=?,document=?,edited_by=?,edited_at=? WHERE slug=?",revision,document,actor.sub,stamp,slug);
  else{
    write("INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at) VALUES(?,'rudi-online',?,?,1,?,?)",slug,revision,document,actor.sub,stamp);
    write("INSERT INTO members(project,email,role,enabled) VALUES(?,?,'owner',1)",slug,email);
    ctx.audit(slug);
  }
  const event=appendEvents(slug,revision,[{key:"setup:"+ctx.args.requestId,details:{
    kind:id?"edit":"create",source:"Workspace MCP",action:"workforce_apply",fields:["Workspace setup"]}}]);
  write(event.sql,...event.params);
  item.assign?.();
  bindProfiles(ctx,item);
}

function summary(item,preview){
  const {spec,revision,unit,manager,supervisionChanges,profiles,workflows}=item;
  return {key:spec.key,action:spec.referenceOnly?"reuse":item.id?"extend":"create",name:spec.name,type:spec.type,manager,supervisionChanges,affectedRuns:item.affectedRuns,
    ...(preview?{id:item.id,revision:spec.revision,previousUnit:item.previousUnit,proposal:spec}:{slug:item.slug,appliedRevision:revision}),
    businessUnit:unit?{name:unit.name,id:preview&&unit.action==="create"?undefined:unit.id}:undefined,
    profiles:profiles.map(p=>({...p,id:preview?undefined:p.id})),supports:spec.supports??[],
    tasks:spec.tasks?.map(t=>t.key),documents:spec.documents?.map(d=>({id:d.key,tasks:d.tasks??[]})),
    deliverables:spec.deliverables?.map(d=>d.key),gaps:[...item.gaps],
    workflows:workflows.map(w=>({...w,id:preview&&w.version===1?undefined:w.id}))};
}

async function recover(ctx,env,fingerprint){
  const {db,email,organization,args}=ctx;
  const stored=await db.prepare("SELECT fingerprint,receipt FROM workspace_setups WHERE organization=? AND owner=? AND request_key=?")
    .bind(organization,email,args.requestId).first();
  if(!stored)return;
  requireSetup(!fingerprint||stored.fingerprint===fingerprint,conflict);
  const receipt=JSON.parse(stored.receipt);
  for(const item of receipt.items){
    const row=await db.prepare(active+" AND p.slug=?").bind(email,item.slug).first();
    requireSetup(row,unavailable);
    item.id=row.id;
    item.revision=row.revision;
    item.changed=row.revision!==item.appliedRevision;
    item.url=(env.WORKSPACE_ORIGIN??"https://workspace.learnrudi.com")+"/workspace/plans/"+row.slug;
    delete item.slug;
  }
  return receipt;
}

async function setup(env,actor,key,args){
  const ctx=reviewContext(env,actor,args);
  const preview=key==="workforce_preview";
  if(key==="workforce_status")return await recover(ctx,env)??{state:"not_found",requestId:args.requestId};
  const fingerprint=await digest([args.reviewVersion,args.proposal]);
  if(!preview){
    const previous=await recover(ctx,env,fingerprint);
    if(previous)return {...previous,duplicate:true};
  }
  const {items,deferred}=await selectItems(ctx);
  requireSetup(items.some(item=>!item.spec.referenceOnly),"Include at least one proposed change.");
  const grouping=await units(ctx,items);
  const people=await identities(ctx,items);
  for(const item of items){
    if(item.spec.referenceOnly)Object.assign(item,{plan:item.before,profiles:[],workflows:[]});
    else await buildTeam(ctx,item,people);
  }
  prepareWork(items,ctx.stamp);
  for(const item of items)if(!item.spec.referenceOnly)storeInitiative(ctx,item);
  for(const item of items){
    if(item.spec.referenceOnly)continue;
    for(const target of item.supports)ctx.write("INSERT OR IGNORE INTO workspace_support(project,operation) VALUES(?,?)",item.slug,target.slug);
    item.workflows=await prepareFlows(ctx,item);
  }
  const reviewVersion=await digest(ctx.observed);
  const response={reviewVersion,items:items.map(item=>summary(item,preview)),deferred,executionEnabled:false};
  if(preview)return {...response,preview:true,profiles:[...people.values()].map(({id,...profile})=>profile),
    units:grouping.map(unit=>({...unit,id:unit.action==="create"?undefined:unit.id}))};
  requireSetup(reviewVersion===args.reviewVersion,"The proposal, destination or records changed. Review another preview before saving.");
  const receipt={...response,requestId:args.requestId,state:"saved"};
  ctx.write("INSERT INTO workspace_setups(organization,owner,actor,request_key,fingerprint,receipt) VALUES(?,?,?,?,?,?)",
    ctx.organization,ctx.email,actor.sub,args.requestId,fingerprint,bounded(receipt));
  try{await ctx.commit()}
  catch{
    const saved=await recover(ctx,env,fingerprint);
    return saved?{...saved,duplicate:true}:{error:"Setup not confirmed. Check workforce_status, then refresh the preview if missing."};
  }
  return await recover(ctx,env,fingerprint)??{error:"Verify the save with workforce_status."};
}

export async function workforce(env,actor,key,args){
  try{return await setup(env,actor,key,args)}
  catch(error){
    // A concurrent identical request can commit between our receipt lookup
    // and a subsequent identity or revision check.
    if(key==="workforce_apply"&&error.message!==conflict){
      const fingerprint=await digest([args.reviewVersion,args.proposal]);
      const result=await recover(reviewContext(env,actor,args),env,fingerprint).catch(()=>null);
      if(result)return {...result,duplicate:true};
    }
    if(error instanceof Conflict)return {error:error.message};
    if(error.message?.startsWith("D1_"))throw error;
    return {error:"Check proposal fields, dates, time zones, links, dependencies and supervised roles."};
  }
}
