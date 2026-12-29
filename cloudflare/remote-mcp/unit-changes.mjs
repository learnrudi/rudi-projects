import {z} from "zod";
import {Conflict,digest,normalized,requireSetup,reviewContext} from "./workforce-review.mjs";
import {portfolioOwner} from "./owner-scope.mjs";

const label=z.string().max(56).regex(/^[^\u0000-\u001f\u007f]+$/);
const existing={id:z.uuid(),revision:z.int().positive()};
const proposal=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("create"),name:label}),
  z.strictObject({action:z.literal("rename"),...existing,name:label}),
  z.strictObject({action:z.literal("merge"),...existing,target:z.strictObject(existing)}),
  z.strictObject({action:z.enum(["archive","restore","delete"]),...existing})
]);

export function registerUnitChanges(register,route){
  const input={organization:z.literal("rudi"),proposal};
  register("business_units_preview","Preview one owner label change. Show the owner affected initiatives before approval. Merge moves assignments and archives the source. Archive requires an empty label. Delete only an archived label.",
    input,true,args=>route("business_units_preview",args));
  register("business_units_apply","Apply only the exact business_units_preview explicitly approved by the owner. Reuse the same requestId and proposal for retries. Never changes access or deletes initiatives.",
    {...input,reviewVersion:z.string().regex(/^[a-f0-9]{64}$/),requestId:z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/)},
    false,args=>route("business_units_apply",args,true));
}

const stale="Business units or assignments changed. Review a new preview.";
async function current(ctx,ref,archived=false){
  const table=archived?"workspace_unit_archive":"workspace_units";
  const unit=await ctx.observe(`SELECT json_object('id',id,'revision',revision,'name',name) AS value
    FROM ${table} WHERE owner=? AND id=?`,ctx.email,ref.id);
  requireSetup(unit?.revision===ref.revision,stale);
  return unit;
}

async function availableName(ctx,value){
  const name=value.normalize("NFC").trim().replace(/\s+/g," ");
  const key=normalized(name);
  requireSetup(name&&name.length<=56&&!["all business units","no business unit"].includes(key),"Choose a valid business unit name.");
  const match=await ctx.observe("SELECT json_quote(id) AS value FROM workspace_units WHERE owner=? AND name_key=?",ctx.email,key);
  requireSetup(!match||ctx.args.proposal.action==="rename"&&match===ctx.args.proposal.id,"Name already used by an active unit.");
  return name;
}

// Never reveal or move a partial membership. Include assignment versions and
// current owner scope in the transaction guard, including after a web edit.
async function affected(ctx,id){
  const count=await ctx.observe("SELECT json(count(*)) AS value FROM workspace_unit_plans WHERE owner=? AND unit_id=?",ctx.email,id);
  requireSetup(count<=100,"Reassign initiatives individually before changing a unit with more than 100 assignments.");
  const rows=await ctx.observe(`SELECT json_group_array(json_object('id',id,'name',name,'assignment',assignment)) AS value FROM (
    SELECT visible.id,visible.name,a.revision AS assignment FROM workspace_unit_plans a
    JOIN (SELECT p.slug,i.plan_uuid AS id,p.document->>'$.name' AS name ${portfolioOwner}) visible ON visible.slug=a.project
    WHERE a.owner=? AND a.unit_id=? ORDER BY visible.id)`,ctx.email,ctx.email,id);
  requireSetup(rows.length===count,"Some assignments are outside writable owner scope. No change saved.");
  return rows;
}

async function planChange(ctx){
  const {email,observe,write,args:{proposal:p}}=ctx;
  const settings=await observe("SELECT json_array(enabled,version) AS value FROM workspace_unit_settings WHERE owner=?",email);
  requireSetup(settings?.[0],"Enable business units in Workspace first.");
  const {action,id}=p;
  const archived=action==="restore"||action==="delete";
  const source=id?await current(ctx,p,archived):null;
  const initiatives=id?await affected(ctx,id):[];
  const result={action,source,initiatives};
  if(action==="create"||action==="restore"||action==="rename"){
    const name=await availableName(ctx,p.name??source.name);
    requireSetup(action!=="rename"||name!==source.name,"Name is unchanged.");
    const revision=source?source.revision+1:1;
    const destination=id??crypto.randomUUID();
    if(action==="rename"){
      write("UPDATE workspace_units SET name=?,name_key=?,revision=? WHERE owner=? AND id=?",name,normalized(name),revision,email,id);
    }else{
      write("INSERT INTO workspace_units(id,owner,name,name_key,revision) VALUES(?,?,?,?,?)",destination,email,name,normalized(name),revision);
    }
    result.destination={id:ctx.args.requestId?destination:id,name,revision};
  }else if(action==="merge"){
    requireSetup(id!==p.target.id,"Choose a different destination.");
    result.destination=await current(ctx,p.target);
    write("UPDATE workspace_unit_plans SET unit_id=?,revision=revision+1 WHERE owner=? AND unit_id=?",p.target.id,email,id);
  }else requireSetup(!initiatives.length,"Move assignments before archiving or deleting a unit.");
  if(archived){
    write("DELETE FROM workspace_unit_archive WHERE owner=? AND id=?",email,id);
  }else if(action==="archive"||action==="merge"){
    write(`INSERT INTO workspace_unit_archive(id,owner,name,name_key,revision)
      SELECT id,owner,name,name_key,revision+1 FROM workspace_units WHERE owner=? AND id=?`,email,id);
    write("DELETE FROM workspace_units WHERE owner=? AND id=?",email,id);
    result.archived={...source,revision:source.revision+1};
  }
  write("UPDATE workspace_unit_settings SET version=? WHERE owner=?",crypto.randomUUID(),email);
  return result;
}

async function receipt(ctx,fingerprint){
  const saved=await ctx.db.prepare("SELECT fingerprint,receipt FROM workspace_unit_receipts WHERE owner=? AND request_key=?")
    .bind(ctx.email,ctx.args.requestId).first();
  if(!saved)return;
  requireSetup(saved.fingerprint===fingerprint,"Request ID already used with different input.");
  return {...JSON.parse(saved.receipt),duplicate:true};
}

export async function unitChange(env,actor,key,args){
  const ctx=reviewContext(env,actor,args);
  const apply=key==="business_units_apply";
  const fingerprint=await digest([args.reviewVersion,args.proposal]);
  try{
    const prior=apply&&await receipt(ctx,fingerprint);
    if(prior)return prior;
    const change=await planChange(ctx);
    const reviewVersion=await digest(ctx.observed);
    if(!apply)return {...change,preview:true,reviewVersion};
    requireSetup(args.reviewVersion===reviewVersion,stale);
    const {initiatives,...labels}=change;
    const saved={...labels,affectedCount:initiatives.length,requestId:args.requestId,reviewVersion,state:"saved"};
    ctx.write("INSERT INTO workspace_unit_receipts(owner,request_key,actor,fingerprint,receipt) VALUES(?,?,?,?,?)",
      ctx.email,args.requestId,actor.sub,fingerprint,JSON.stringify(saved));
    await ctx.commit();
    return saved;
  }catch(error){
    if(apply){
      try{
        const prior=await receipt(ctx,fingerprint);
        if(prior)return prior;
      }catch(retry){if(retry instanceof Conflict)return {error:retry.message}}
    }
    if(error instanceof Conflict)return {error:error.message};
    throw error;
  }
}
