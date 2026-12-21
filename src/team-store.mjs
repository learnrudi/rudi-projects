import {projectMembers,collaborationLoader,checkGrant} from "./team-policy.mjs";

const durations={day:86400000,week:604800000};

// The caller locks the project first, then this policy row in both transaction
// phases. This binding lives only for that transaction and authenticated scope.
export async function teamStore(api,db,context,project,binding,write){
  const {tenantId,workspaceId,actorId}=context;
  const scope={tenantId,workspaceId,projectId:project.id};
  const keys=[tenantId,workspaceId,project.id];
  const deny=()=>{throw new api.UiError(403,"Access unavailable.")};
  const stale=()=>{throw new api.UiError(409,"Reload permissions.")};
  const state=(await db.query(`select a.* from workspace_work.project_team_access a
    join workspace_work.projects p on p.tenant_id=a.tenant_id and p.workspace_id=a.workspace_id
      and p.id=a.project_id and p.owner_id=a.owner_id
    where a.tenant_id=$1 and a.workspace_id=$2 and a.project_id=$3
    for ${write?"update":"share"} of a`,keys)).rows[0];
  if(!state||project.taskPolicyVersion!==undefined)deny();
  const people=await api.activePeople(db,context,project);
  const members=projectMembers(project,state,people);
  // Apply the internal pilot boundary before resolving the actor, returning
  // a Team roster, suggesting assignees or offering permission changes.
  if(binding.internalOnly)for(const [id,member] of members)if(!member.internal)members.delete(id);
  const owner=members.get(state.owner_id);
  const actor=members.get(actorId);
  if(!actor?.grant||owner?.role!=="owner"||!owner.internal||!owner.grant)deny();
  const load=collaborationLoader(scope,project,state,members,actorId,binding);
  const revision=state.revision;
  const manage=actor===owner&&actor.grant.tabs.team==="edit"&&actor.grant.tabs.overview!=="hidden";
  const list=manage?[...members.values()].map(({id,name,role,grant,internal})=>({
    id,name,role,internal,enabled:!!grant,
    visibleTabs:grant?Object.values(grant.tabs).filter(level=>level!=="hidden").length:0,
    edits:grant?.edit===true,delegated:grant?.until>Date.now(),
    hasTasks:!!grant&&(grant.tabs.tasks!=="hidden"||grant.tabs.gantt!=="hidden")
  })):null;
  async function permission(action,memberId){
    if(!manage||memberId===actorId||!members.has(memberId)||members.get(memberId).role==="owner")deny();
    const principal={kind:"human",id:actorId};
    const resource={kind:"project",id:project.id};
    const service=new api.ProjectAuthorizationService({
      resolve:async()=>({principal,resource,scope,policyRevision:revision,current:true,sourceAllowed:true,
        member:{role:actor.role,overrides:{}},limits:actor.grant.tabs,readable:["name"],writable:[],
        actions:["resource.read","project.member.change","project.member.revoke"]}),
      record:load.record
    });
    const decision=await service.decide({...principal,tenantId,workspaceId,readOnly:false},
      {version:1,mode:"enforce",principal,scope,resource,action,via:"overview",fields:[],policyRevision:revision});
    if(!api.isProjectAuthorizationDecision(decision)||decision.decision!=="allow")deny();
    return decision.correlationId;
  }
  async function handle(q){
    if(q.action==="team.version")return {policyRevision:revision};
    const revoke=q.action==="team.revoke";
    const action=revoke?"project.member.revoke":"project.member.change";
    const decision=await permission(q.action==="team.read"?"resource.read":action,q.memberId);
    if(q.policyRevision!==revision)stale();
    const entry=members.get(q.memberId);
    const {id,limits,internal,role,grant}=entry;
    const response={memberId:id,limits,internal,role,grant,policyRevision:revision,projectRevision:project.revision};
    if(q.action==="team.read")return response;
    if(!write||project.revision!==q.projectRevision)stale();
    let next=null;
    if(revoke){
      if(!grant)deny();
    }else{
      const {tabs,edit,comments,handoff}=q.settings;
      const now=Date.now();
      if(handoff==="keep"&&!(grant?.until>now))stale();
      const until=handoff==="keep"?grant.until:handoff==="none"?null:now+durations[handoff];
      next={tabs,edit,comments,until};
      if(!checkGrant(entry,next))deny();
    }
    const result=await db.query(`update workspace_work.project_team_access set
      grants=case when $6::jsonb is null then grants-$5::text else jsonb_set(grants,array[$5::text],$6) end,
      revision=revision+1 where tenant_id=$1 and workspace_id=$2 and project_id=$3 and revision=$4
      returning revision`,[...keys,revision,id,next]);
    if(result.rowCount!==1)stale();
    await db.query(`insert into workspace_work.project_team_history
      (tenant_id,workspace_id,project_id,revision,project_revision,actor_id,member_id,action,decision_id,previous_grant,next_grant)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [...keys,revision+1,project.revision,actorId,id,action,decision,grant,next]);
    return {saved:true,policyRevision:revision+1};
  }
  return {load,handle,list,revision,tabs:actor.grant.tabs};
}

// Adapter for Cloud's existing scoped transports. Resolve every policy from
// their own transaction. In particular, never cache the editor's last result.
export function cloudTeamResolver(api,binding,record){
  if(typeof record!=="function")throw Error("Cloud decision recorder required.");
  async function resolve(db,q,op){
    const {scope,actorId}=q;
    if(scope.workspaceId!==binding.workspaceId||scope.projectId!==binding.projectId||
        scope.tenantId!==binding.tenantId)return op==="rows"?[]:null;
    const context={tenantId:scope.tenantId,workspaceId:scope.workspaceId,actorId};
    const project=await api.readProject(db,context,scope.projectId);
    const current=await teamStore(api,db,context,project,binding,false);
    return op?current.load[op](db,q):current.load(db,q);
  }
  const load=(db,q)=>resolve(db,q);
  load.resource=(db,q)=>resolve(db,q,"resource");
  load.rows=(db,q)=>resolve(db,q,"rows");
  load.record=record;
  return load;
}
