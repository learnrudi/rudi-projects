import {audit} from "../invitations.mjs";
import {checksum,maxRow} from "../storage.mjs";
import {proofGuard} from "./owner-identity.mjs";

export const encode=value=>new TextEncoder().encode(JSON.stringify(value));
export const digest=value=>checksum(encode(value));
export const normalized=name=>name.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
export class Conflict extends Error {}
export function requireSetup(valid,message){
  if(!valid)throw new Conflict(message);
}
export function unique(items,key){
  const index=new Map(items.map(item=>[key(item),item]));
  requireSetup(index.size===items.length,"Duplicate item. Use one key for each approved record.");
  return index;
}
export function bounded(value){
  requireSetup(encode(value).length<=maxRow,"Item too large. Split this setup before approving.");
  return JSON.stringify(value);
}

// Read only the facts that affect this decision. Replay each predicate as
// the first part of the atomic D1 batch, before any inserts or updates.
export function reviewContext(env,actor,args){
  const db=env.DB.withSession("first-primary"),organization=env.ORGANIZATION??"rudi";
  const {email,sub}=actor,proof=proofGuard(actor);
  const checks=[],reads=[],writes=[],observed=[organization,env.WORKSPACE_ORIGIN,email,sub,proof.values,args.proposal];
  const statement=(sql,...values)=>db.prepare(sql).bind(...values);
  function guard(sql,...values){
    reads.push({sql,values});
    checks.push(statement("INSERT INTO workspace_preconditions(valid) SELECT ("+sql+")",...values));
  }
  if(proof.sql)guard("1"+proof.sql,...proof.values);
  async function observe(sql,...values){
    const value=await statement(sql,...values).first("value");
    observed.push([values,value]);
    guard("("+sql+") IS ?",...values,value);
    return value===null?null:JSON.parse(value);
  }
  async function unchanged(){
    const sql=reads.map(r=>"("+r.sql+")").join(" AND ");
    return !!await statement("SELECT 1 AS ok WHERE "+sql,...reads.flatMap(r=>r.values)).first("ok");
  }
  const write=(...params)=>writes.push(statement(...params));
  const stamp=new Date().toISOString();
  return {db,organization,email,actor,observe,observed,guard,unchanged,write,stamp,args,
    audit:slug=>writes.push(audit(db,slug,actor,"create",null)),commit:()=>db.batch([...checks,...writes])};
}

export async function units(ctx,items){
  const {email,observe,write,args}=ctx;
  const selected=items.filter(item=>item.spec.unit);
  if(!selected.length)return [];
  const settings=await observe("SELECT json_array(enabled,version) AS value FROM workspace_unit_settings WHERE owner=?",email);
  if(!settings?.[0]){
    requireSetup(args.proposal.enableUnits,"Grouping is off. Include enabling business units in the review or remove unit assignments.");
    write("INSERT INTO workspace_unit_settings(owner,enabled,version) VALUES(?,1,?) ON CONFLICT(owner) DO UPDATE SET enabled=1,version=excluded.version",email,crypto.randomUUID());
  }
  const found=new Map();
  for(const item of selected){
    const name=item.spec.unit.normalize("NFC").trim().replace(/\s+/g," ");
    const key=normalized(name);
    requireSetup(!/[\u0000-\u001f\u007f]/.test(item.spec.unit)&&!["all business units","no business unit"].includes(key),"Use a valid business unit name.");
    if(!found.has(key)){
      const prior=await observe("SELECT json_object('id',id,'name',name,'revision',revision) AS value FROM workspace_units WHERE owner=? AND name_key=?",email,key);
      const unit=prior??{id:crypto.randomUUID(),name,revision:1};
      if(!prior)write("INSERT INTO workspace_units(id,owner,name,name_key) VALUES(?,?,?,?)",unit.id,email,name,key);
      found.set(key,{...unit,action:prior?"reuse":"create",enableGrouping:!settings?.[0]});
    }
    item.unit=found.get(key);
    const old=await observe("SELECT json_array(unit_id,revision) AS value FROM workspace_unit_plans WHERE owner=? AND project=?",email,item.slug);
    item.previousUnit=old?.[0]??null;
    if(old?.[0]!==item.unit.id)item.assign=()=>write(
      "INSERT INTO workspace_unit_plans(owner,project,unit_id) VALUES(?,?,?) ON CONFLICT(owner,project) DO UPDATE SET unit_id=excluded.unit_id,revision=revision+1",email,item.slug,item.unit.id);
  }
  return [...found.values()];
}
