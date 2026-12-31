import {requireSetup,unique} from "./workforce-review.mjs";
import {teamAt,supervised} from "./workforce-staffing.mjs";

export const sourceAt=(ctx,key)=>ctx.observe(`SELECT json_object('connector',connector,'resource',resource,
  'enabled',enabled,'revision',revision) AS value FROM workforce_sources WHERE owner=? AND source_id=?`,ctx.email,key);

const policyAt=(ctx,slug,key,name)=>ctx.observe(`SELECT json_object('revision',revision,'actions',json(actions),
  'expiresAt',expires,'taskId',task_id,'runId',run_id,'sourceRevision',source_revision,'ceiling',ceiling_revision)
  AS value FROM workforce_policies WHERE owner=? AND project=? AND source_id=? AND member=?`,ctx.email,slug,key,name);

async function limitWork(ctx,slug,member,{taskId,runId}){
  requireSetup(!taskId||!runId,"Choose one task or one run.");
  if(taskId){
    const task=await ctx.observe(`SELECT json_object('assignee',t.value->>'$.assignee','status',t.value->>'$.status') AS value
      FROM projects p,json_each(p.document,'$.tasks') t WHERE p.slug=? AND t.value->>'$.retired' IS NULL AND t.value->>'$.id'=?`,slug,taskId);
    requireSetup(task&&["Planned","In progress"].includes(task.status)&&task.assignee?.split(",").some(n=>n.trim()===member),
      "Choose open work assigned to this member.");
  }
  if(runId){
    const claimed=await ctx.observe(`SELECT json_array(version,EXISTS(SELECT 1 FROM json_each(document,'$.steps') s
      WHERE s.value->>'$.assignee'=? AND s.value->>'$.state'='Claimed'),document->>'$.paused',document->>'$.rejected') AS value
      FROM operation_records WHERE project=? AND EXISTS (SELECT 1 FROM projects p WHERE p.slug=operation_records.project
        AND p.document->>'$.type'='role') AND record=? AND kind='run' ORDER BY version DESC LIMIT 1`,member,slug,runId);
    requireSetup(claimed?.[1]&&!claimed[2]&&!claimed[3],"This run requires a current claim by that member.");
  }
}

const live=policy=>policy&&(!policy.expiresAt||Date.parse(policy.expiresAt)>Date.now());
const allowed=(policy,actions,source)=>live(policy)&&policy.sourceRevision===source.revision&&
  actions.every(action=>policy.actions.includes(action));

async function current(ctx,input,actions){
  const {id,profileId,sourceId}=input;
  const team=await teamAt(ctx,id);
  const source=await sourceAt(ctx,sourceId);
  requireSetup(source,"Select a registered resource.");
  const member=team.people.find(m=>m.profileId===profileId);
  requireSetup(!profileId||member?.type==="agent","Select an agent on this initiative.");
  const name=profileId?member.name:"";
  const ceiling=await policyAt(ctx,team.slug,sourceId,"");
  const prior=name?await policyAt(ctx,team.slug,sourceId,name):ceiling;
  if(actions.length){
    requireSetup(source.enabled&&!["Paused","Archived"].includes(team.stage),"Inactive initiative or source.");
    if(profileId){
      requireSetup(supervised(team,member),"Confirm this agent's human supervisor.");
      requireSetup(allowed(ceiling,actions,source),"Action outside the current initiative policy.");
      await limitWork(ctx,team.slug,name,input);
    }
  }
  return {team,source,name,ceiling,prior};
}

export async function policyChange(ctx,input){
  const {actions,sourceId,expiresAt,profileId,taskId,runId}=input;
  unique(actions,a=>a);
  const {team,source,name,ceiling,prior}=await current(ctx,input,actions);
  if(actions.length){
    requireSetup(!profileId||expiresAt,"Assignment policies need an expiry.");
    if(expiresAt){
      requireSetup(Date.parse(expiresAt)>Date.now()&&(!name||!ceiling.expiresAt||
        Date.parse(expiresAt)<=Date.parse(ceiling.expiresAt)),"Use a future expiry within the initiative window.");
      ctx.guard("julianday(?) > julianday('now')",expiresAt);
    }
  }else requireSetup(prior&&!expiresAt&&!taskId&&!runId,"Revoke an existing policy without extra conditions.");
  const params=[ctx.email,team.slug,sourceId,name];
  if(!actions.length){
    ctx.write("DELETE FROM workforce_policies WHERE owner=? AND project=? AND source_id=? AND member=?",...params);
  }else{
    ctx.write(`INSERT INTO workforce_policies(owner,project,source_id,member,actions,expires,task_id,run_id,source_revision,ceiling_revision)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,project,source_id,member) DO UPDATE SET
      actions=excluded.actions,expires=excluded.expires,task_id=excluded.task_id,run_id=excluded.run_id,
      source_revision=excluded.source_revision,ceiling_revision=excluded.ceiling_revision,revision=revision+1`,
      ...params,JSON.stringify(actions),expiresAt??null,taskId??null,runId??null,source.revision,name?ceiling.revision:null);
  }
  let cleared=0;
  if(!name){
    const where=" FROM workforce_policies WHERE owner=? AND project=? AND source_id=? AND member<>''";
    cleared=await ctx.observe("SELECT json(count(*)) AS value"+where,...params.slice(0,3));
    ctx.write("DELETE"+where,...params.slice(0,3));
  }
  return {previous:prior,clearedAssignments:cleared,member:name,source,revision:team.revision};
}

export async function accessCheck(ctx,args){
  const {action,sourceId,taskId,runId}=args;
  const {prior,source,ceiling}=await current(ctx,args,[action]);
  requireSetup(allowed(prior,[action],source)&&prior.ceiling===ceiling.revision&&
    (!prior.taskId||prior.taskId===taskId)&&(!prior.runId||prior.runId===runId),"No current matching assignment policy.");
  requireSetup(await ctx.unchanged()&&live(ceiling)&&live(prior),"Policy changed. Check again.");
  return {policyAllows:true,sourceId,resource:source.resource,connector:source.connector,
    action,expiresAt:prior.expiresAt,providerAuthorized:false,requiresHostVerification:true};
}
