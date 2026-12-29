import {assignmentConnectors} from "./assignment-connectors.mjs";
import {bounded,Conflict,digest,normalized,requireSetup,reviewContext,unique} from "./workforce-review.mjs";
import {accessCheck,policyChange,sourceAt} from "./workforce-access.mjs";
import {profileAt,page,profiles,recommend,teamAt,verifyIds} from "./workforce-staffing.mjs";
import {workforceTools} from "./workforce-management.mjs";

async function title(ctx,p){
  const profile=await profileAt(ctx,p.profileId,false);
  const previous=await ctx.observe(`SELECT json_object('title',title,'revision',revision) AS value
    FROM workspace_team_titles WHERE owner=? AND profile_id=?`,ctx.email,p.profileId);
  requireSetup(p.title!==(previous?.title??""),"Choose a different shared title.");
  ctx.write(`INSERT INTO workspace_team_titles(owner,profile_id,title) VALUES(?,?,?)
    ON CONFLICT(owner,profile_id) DO UPDATE SET title=excluded.title,revision=revision+1`,
    ctx.email,p.profileId,p.title);
  return {profile,previous};
}

async function capabilities(ctx,p){
  const agent=await profileAt(ctx,p.profileId,true);
  unique(p.skills,normalized);
  unique(p.connectors,normalized);
  const previous=await ctx.observe(`SELECT json_object('skills',json(skills),'connectors',json(connectors),
    'revision',revision) AS value FROM workforce_capabilities WHERE owner=? AND profile_id=?`,ctx.email,p.profileId);
  if(!p.skills.length&&!p.connectors.length){
    requireSetup(previous,"This profile has no shared capabilities.");
    ctx.write("DELETE FROM workforce_capabilities WHERE owner=? AND profile_id=?",ctx.email,p.profileId);
  }else ctx.write(`INSERT INTO workforce_capabilities(owner,profile_id,skills,connectors) VALUES(?,?,?,?)
    ON CONFLICT(owner,profile_id) DO UPDATE SET skills=excluded.skills,connectors=excluded.connectors,revision=revision+1`,
    ctx.email,p.profileId,bounded(p.skills),bounded(p.connectors));
  return {agent,previous};
}

async function source(ctx,p){
  const previous=await sourceAt(ctx,p.sourceId);
  requireSetup(previous?previous.connector===p.connector&&previous.resource===p.resource&&
    !!previous.enabled!==p.enabled:p.enabled,"Create a new resource alias or change only its enabled state.");
  const match=await ctx.observe("SELECT json_quote(source_id) AS value FROM workforce_sources WHERE owner=? AND connector=? AND resource=?",
    ctx.email,p.connector,p.resource);
  requireSetup(!match||match===p.sourceId,"That resource is registered. Reuse its ID.");
  ctx.write(`INSERT INTO workforce_sources(owner,source_id,connector,resource,enabled) VALUES(?,?,?,?,?)
    ON CONFLICT(owner,source_id) DO UPDATE SET enabled=excluded.enabled,revision=revision+1`,
    ctx.email,p.sourceId,p.connector,p.resource,Number(p.enabled));
  const affected=await ctx.observe(`SELECT json_group_array(json_array(project,member,revision)) AS value
    FROM workforce_policies WHERE owner=? AND source_id=? ORDER BY project,member`,ctx.email,p.sourceId);
  if(!p.enabled)ctx.write("DELETE FROM workforce_policies WHERE owner=? AND source_id=?",ctx.email,p.sourceId);
  return {previous,clearedPolicies:affected.length};
}

async function program(ctx,p){
  unique(p.initiativeIds,id=>id);
  const previous=await ctx.observe(`SELECT json_object('name',name,'initiativeIds',json(initiatives),'revision',revision)
    AS value FROM workforce_programs WHERE owner=? AND program_id=?`,ctx.email,p.programId);
  requireSetup(p.initiativeIds.length>=2||previous&&!p.initiativeIds.length,"Group at least two initiatives or retire an existing Program.");
  await verifyIds(ctx,[...new Set([...previous?.initiativeIds??[],...p.initiativeIds])]);
  ctx.write(`INSERT INTO workforce_programs(owner,program_id,name,initiatives) VALUES(?,?,?,?)
    ON CONFLICT(owner,program_id) DO UPDATE SET name=excluded.name,initiatives=excluded.initiatives,revision=revision+1`,
    ctx.email,p.programId,p.name,bounded(p.initiativeIds));
  return {previous,grantsInherited:false};
}

async function catalog(ctx,args){
  const {section,id,profileId}=args;
  if(section==="profiles"&&id&&profileId)return assignmentConnectors(ctx,args);
  requireSetup(!!id===(section==="policies")&&(!profileId||section==="profiles"),"Use an initiative ID for policies or a profile ID for profiles.");
  if(section==="profiles")return page(await profiles(ctx,profileId),args);
  if(section==="sources"){
    const {results}=await ctx.db.prepare(`SELECT source_id AS sourceId,connector,resource,enabled,revision
      FROM workforce_sources WHERE owner=? ORDER BY source_id`).bind(ctx.email).all();
    return page(results.map(r=>({...r,enabled:!!r.enabled})),args);
  }
  if(section==="programs"){
    const {results}=await ctx.db.prepare(`SELECT program_id AS programId,name,initiatives,revision
      FROM workforce_programs WHERE owner=? AND json_array_length(initiatives)>0 ORDER BY program_id`).bind(ctx.email).all();
    const items=page(results.map(({initiatives,...r})=>({...r,initiativeIds:JSON.parse(initiatives)})),args);
    await verifyIds(ctx,[...new Set(items.items.flatMap(r=>r.initiativeIds))]);
    return items;
  }
  const team=await teamAt(ctx,id);
  const {results}=await ctx.db.prepare(`SELECT source_id AS sourceId,member,actions,expires AS expiresAt,
    task_id AS taskId,run_id AS runId,revision FROM workforce_policies WHERE owner=? AND project=? ORDER BY source_id,member`)
    .bind(ctx.email,team.slug).all();
  requireSetup(await ctx.unchanged(),"Initiative changed. Refresh.");
  return page(results.map(r=>({...r,profileId:team.people.find(m=>m.name===r.member)?.profileId,
    actions:JSON.parse(r.actions),expired:!!r.expiresAt&&Date.parse(r.expiresAt)<=Date.now()})),args);
}

async function visible(ctx,p){
  if(p.id)await teamAt(ctx,p.id);
  if(p.initiativeIds)await verifyIds(ctx,p.initiativeIds);
  if(["capabilities","title"].includes(p.kind))await profileAt(ctx,p.profileId,p.kind==="capabilities");
}
async function history(ctx,args){
  const where=["organization='rudi'","owner=?","request_key LIKE 'manage:%'"],params=[ctx.email];
  for(const key of ["id","profileId","sourceId"])if(args[key]){
    where.push("receipt->>'$.change."+key+"'=?");
    params.push(args[key]);
  }
  const {limit=25,offset=0}=args;
  const {results}=await ctx.db.prepare("SELECT receipt,recorded_at AS recordedAt,count(*) OVER() AS total FROM workspace_setups WHERE "+
    where.join(" AND ")+" ORDER BY recorded_at DESC,rowid DESC LIMIT ? OFFSET ?").bind(...params,limit,offset).all();
  const items=[];
  for(const row of results){
    const {change,requestId}=JSON.parse(row.receipt);
    await visible(ctx,change);
    items.push({change,requestId,recordedAt:row.recordedAt});
  }
  const total=results[0]?.total??0;
  return {items,offset,total,nextOffset:offset+limit<total?offset+limit:null};
}

async function replay(ctx,key,fingerprint){
  const row=await ctx.db.prepare("SELECT actor,fingerprint,receipt FROM workspace_setups WHERE organization='rudi' AND owner=? AND request_key=?")
    .bind(ctx.email,key).first();
  if(!row)return;
  requireSetup(row.actor===ctx.actor.sub&&row.fingerprint===fingerprint,"Use the original approved request.");
  const receipt=JSON.parse(row.receipt);
  await visible(ctx,receipt.change);
  return {...receipt,duplicate:true};
}

async function manage(ctx,apply){
  const {requestId,proposal:p,reviewVersion:version}=ctx.args;
  const key="manage:"+requestId;
  const fingerprint=await digest([p,version]);
  const receipt=apply&&await replay(ctx,key,fingerprint);
  if(receipt)return receipt;
  const prepare={title,capabilities,source,initiative:policyChange,assignment:policyChange,program};
  const impact=await prepare[p.kind](ctx,p);
  const reviewVersion=await digest(ctx.observed);
  if(!apply)return {preview:true,reviewVersion,change:p,impact,providerAuthorized:false};
  requireSetup(version===reviewVersion,"Review changed. Preview again and request fresh approval.");
  const saved={state:"saved",change:p,reviewVersion,requestId,providerAuthorized:false};
  ctx.write("INSERT INTO workspace_setups(organization,owner,actor,request_key,fingerprint,receipt) VALUES('rudi',?,?,?,?,?)",
    ctx.email,ctx.actor.sub,key,fingerprint,bounded(saved));
  try{await ctx.commit()}catch(error){
    const prior=await replay(ctx,key,fingerprint);
    if(prior)return prior;
    throw error;
  }
  return saved;
}

export async function management(env,actor,key,args){
  const ctx=reviewContext(env,actor,args);
  const [list,,apply,check,staff,log]=workforceTools;
  try{
    if(key===list)return await catalog(ctx,args);
    if(key===staff)return await recommend(ctx,args);
    if(key===log)return await history(ctx,args);
    if(key===check)return await accessCheck(ctx,args);
    return await manage(ctx,key===apply);
  }catch(error){
    if(key===check)return {policyAllows:false,providerAuthorized:false,reason:error instanceof Conflict?error.message:"Cannot verify policy."};
    return {error:error instanceof Conflict?error.message:"Unable to verify this change. Refresh or retry the identical request."};
  }
}
