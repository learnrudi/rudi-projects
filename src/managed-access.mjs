// Construct Cloud facts from the current transaction. Do not infer permission
// from the displayed role, a local plan, or an earlier browser decision.
import {isDeepStrictEqual} from "node:util";
import {displayState} from "./managed-request.mjs";

export async function taskAccess(api,db,context,project,binding,teamPolicy){
  const {actorId,tenantId,workspaceId}=context;
  const scope={tenantId,workspaceId,projectId:project.id};
  const deny=()=>{throw new api.UiError(403,"Task unavailable.")};
  const stale=()=>{throw new api.UiError(409,"Reload the project.")};
  const roster=await api.workPeople(db,context,actorId);
  const people=new Map();
  for(const member of project.members){
    if(!roster.some(person=>person.id===member.id))continue;
    if(await api.canReadPilot(db,{tenantId,workspaceId,principalId:member.id,resourceId:workspaceId}))
      people.set(member.id,member);
  }
  const actor=people.get(actorId);
  if(!actor)deny();
  const owner=[...people.values()].find(m=>m.role==="owner");
  const person=member=>({id:member.id,name:member.name});
  const name=id=>people.get(id)?.name??"Project member";
  const internal=new Set((await db.query(`select principal_id from managed_ai.workspace_memberships
    where tenant_id=$1 and workspace_id=$2 and active and revoked_at is null and principal_kind='human'
    and (identity_tenant_id=tenant_id or role='manager') and principal_id=any($3::uuid[])`,
    [tenantId,workspaceId,[...people.keys()]])).rows.map(r=>r.principal_id));
  // Each instance lasts one locked transaction. Never retain decisions. The
  // final release and backend writer each load their own current facts.
  const policies=new Map();
  async function policyFor(taskId,id){
    const key=taskId+"/"+id;
    if(policies.has(key))return policies.get(key);
    if(!people.has(id))return null;
    const value=await binding.loadCollaboration(db,{scope:{...scope},actorId:id,taskId});
    if(!value||value.sourceAllowed===false||value.visible!==true||value.taskId!==taskId||value.actorId!==id||
       !isDeepStrictEqual(value.scope,scope)||!Number.isSafeInteger(value.revision)||value.revision<1)return null;
    policies.set(key,value);
    return value;
  }

  // Same server loader used for Cloud's independent, final write check.
  async function resolve({principal,resource}){
    const policy=await policyFor(resource.id,principal.id);
    const task=project.tasks.find(t=>t.id===resource.id);
    if(!policy||!task)return null;
    const {revision,actions,limits,readable,writable,targets,delegation}=policy;
    return {principal,scope,resource,current:true,sourceAllowed:true,policyRevision:revision,
      actions,limits,readable,writable,member:{role:people.get(principal.id).role,overrides:policy.overrides??{}},
      taskPermissions:{internal:internal.has(principal.id)&&policy.internal===true,
        revision:project.revision,ownerId:owner?.id??"",assigneeIds:task.ownerId?[task.ownerId]:[],
        targets:targets.filter(t=>t.kind==="human"&&people.has(t.id)),delegation}};
  }
  // A member lookup evaluates another person's capabilities. Preserve the
  // authenticated requester separately from the subject of that decision.
  const auth=new api.ProjectAuthorizationService({resolve,
    record:event=>binding.recordDecision(event,{requestedBy:actorId,scope:{...scope}})});
  async function decide(q,action,options={},id=actorId){
    const principal={kind:"human",id};
    const result=await auth.decide({tenantId,workspaceId,...principal,readOnly:false},{
      version:1,mode:q.previewAs?"preview":"enforce",principal,scope,resource:{kind:"task",id:q.id},
      via:q.via,policyRevision:q.policyRevision,action,fields:[],...options,
      ...(q.previewAs?{previewAs:q.previewAs}:{})
    });
    if(!api.isProjectAuthorizationDecision(result))deny();
    if(result.reason==="stale_policy")stale();
    return result.decision==="allow"?result:null;
  }
  async function read(q,id=actorId){
    const result=await decide(q,"resource.read",{},id);
    return result?.access?.actions.includes("resource.read")?result:null;
  }
  async function canReceive(taskId,id){
    const policy=await policyFor(taskId,id);
    if(!policy)return false;
    const via=policy.limits.tasks==="hidden"?"gantt":"tasks";
    return !!await read({id:taskId,policyRevision:policy.revision,via},id);
  }
  async function targets(q,task,id,firstOnly=false){
    const accepted=[];
    for(const to of people.values()){
      if(task.ownerId===to.id)continue;
      const assignment={fromId:task.ownerId,toId:to.id};
      const decision=await decide(q,"task.reassign",{taskRevision:project.revision,assignment},id);
      if(!decision||!await canReceive(task.id,to.id))continue;
      accepted.push({...assignment,name:to.name,decision});
      if(firstOnly)break;
    }
    return accepted;
  }
  // Only project a section when Cloud released the file both in Library
  // and on the visible task. Never expose a stored URL or task identifier here.
  async function fileSections(items,visible,policyRevision){
    const ids=new Set(items.map(item=>item.id));
    const linked=new Set((project.files??[]).filter(file=>ids.has(file.id)&&visible.has(file.taskId)).map(file=>file.taskId));
    const labels=new Map();
    for(const taskId of linked){
      const detail=await api.scopedView(db,context,project,{via:"tasks",policyRevision},taskId);
      if(detail.policyRevision!==policyRevision||!detail.items.some(t=>t.id===taskId))continue;
      for(const file of detail.files??[])if(ids.has(file.id))labels.set(file.id,visible.get(taskId).group);
    }
    return items.map(item=>labels.has(item.id)?{...item,section:labels.get(item.id)}:item);
  }
  const mayInspect=read=>actorId===owner?.id&&internal.has(actorId)&&read?.access.tabs.team==="edit";
  async function workspace(){
    const tasks=[];
    let tabs=teamPolicy?.tabs,policyRevision=teamPolicy?.revision,inspect=true;
    for(const task of project.tasks){
      const policy=await policyFor(task.id,actorId);
      if(!policy)continue;
      if(policy.limits.tasks==="hidden"&&policy.limits.gantt==="hidden")continue;
      const q={id:task.id,via:policy.limits.tasks==="hidden"?"gantt":"tasks",policyRevision:policy.revision};
      const result=await read(q);
      if(!result)continue;
      const access=result.access;
      if(policyRevision!==undefined&&policyRevision!==policy.revision)stale();
      policyRevision=policy.revision;
      if(!teamPolicy){
        tabs??={...access.tabs,deliverables:"hidden",analytics:"hidden",library:"hidden"};
        for(const key of Object.keys(tabs)){
          if(access.tabs[key]==="hidden")tabs[key]="hidden";
          else if(access.tabs[key]==="view"&&tabs[key]==="edit")tabs[key]="view";
        }
      }
      inspect&&=mayInspect(result)&&policy.internal===true;
      const field=key=>access.readableFields.includes(key)?task[key]??"":"";
      // Include only the current actor's date capabilities and revision. The
      // write path resolves the actor, tab and fields again under lock.
      const schedule=access.tabs.gantt==="edit"&&access.actions.includes("task.update")&&
        field("start")&&field("due")?["start","due"].filter(key=>access.writableFields.includes(key)):[];
      const group=project.sections?.find(s=>s.id===task.sectionId)?.name??"Tasks";
      tasks.push({...(schedule.length?{schedule,taskRevision:project.revision}:{}),id:task.id,name:field("title")||"Work item",status:displayState(field("state"))??"",
        group:access.tabs.tasks==="hidden"?"Tasks":group,parentId:task.parentId,kind:"work",start:field("start"),end:field("due"),lead:"",needs:[],
        assignee:task.ownerId&&access.tabs.team!=="hidden"?name(task.ownerId):""});
    }
    if(!tabs||(!teamPolicy&&tabs.tasks==="hidden"&&tabs.gantt==="hidden"))deny();
    const visible=new Map(tasks.map(task=>[task.id,task]));
    for(const task of tasks){
      const parent=visible.get(task.parentId);
      if(!parent)delete task.parentId;
      else task.group=parent.group;
    }
    const dates=tasks.flatMap(t=>[t.start,t.end]).filter(Boolean).sort();
    const month=(dates[0]??new Date().toISOString()).slice(0,7);
    if(teamPolicy){
      const records={};
      for(const via of ["overview","team","deliverables","analytics","library"]){
        if(tabs[via]==="hidden")continue;
        const view=await api.scopedView(db,context,project,{via,policyRevision});
        records[via]=view.items;
      }
      if(records.library?.length&&tabs.tasks!=="hidden")
        records.library=await fileSections(records.library,visible,policyRevision);
      const team=(records.team??[]).map(m=>({id:m.id,name:m.name,role:m.description,type:"human"}));
      const plan={type:"project",name:records.overview?.[0]?.name??"Project",
        objective:records.overview?.[0]?.summary??"",month,tasks,team};
      const {deliverables,analytics,library}=records;
      return {plan,tabs,policyRevision,records:{deliverables,analytics,library},
        label:"RUDI Cloud",teamPermissions:true,
        ...(teamPolicy.list?{accessList:teamPolicy.list}:{})};
    }
    const team=tabs.team==="hidden"?[]:[...people.values()].map(m=>({...person(m),role:m.role,type:"human"}));
    const plan={type:"project",name:project.name,month,tasks,team};
    return {plan,tabs,policyRevision,label:"RUDI Cloud",
      ...(inspect?{accessList:team.map(person)}:{})};
  }
  async function details(q){
    const task=project.tasks.find(t=>t.id===q.id);
    if(!task)deny();
    if(q.previewAs||q.action==="access"){
      if(!mayInspect(await read({...q,previewAs:undefined}))||
        (await policyFor(q.id,actorId))?.internal!==true)deny();
    }
    const id=q.memberId??actorId;
    const result=await read(q,id);
    if(!result)deny();
    const taskRevision=project.revision;
    const comments=await decide(q,"task.comment.read",{},id);
    const post=comments&&!q.previewAs?await decide(q,"task.comment.post",{taskRevision},id):null;
    const pairs=q.previewAs?[]:await targets(q,task,id,!!q.memberId);
    if(q.memberId)return {taskId:q.id,actions:[...(comments?["task.comment.read"]:[]),
      ...(post?["task.comment.post"]:[]),...(pairs.length?["task.reassign"]:[])]};
    const fields={};
    for(const key of ["title","description","state","start","due"]){
      if(result.access.readableFields.includes(key))fields[key]=key==="state"?displayState(task.state):task[key]??"";
    }
    const assignees=task.ownerId&&result.access.tabs.team!=="hidden"?[{id:task.ownerId,name:name(task.ownerId)}]:[];
    const detail={id:q.id,taskRevision,fields,assignees,"resource.read":result,targets:pairs};
    if(comments){
      detail["task.comment.read"]=comments;
      detail.comments=project.messages.filter(m=>m.taskId===q.id&&m.clientVisible===false)
        .map(m=>({author:m.authorName,at:m.at,text:m.body}));
      if(post)detail["task.comment.post"]=post;
    }
    return detail;
  }
  async function authorize(q){
    const task=project.tasks.find(t=>t.id===q.id);
    if(!task||!await read(q))deny();
    if(project.revision!==q.taskRevision)stale();
    if(q.assignment&&q.assignment.fromId!==task.ownerId)stale();
    const options={fields:Object.keys(q.changes??{})};
    if(q.action!=="task.update")options.taskRevision=q.taskRevision;
    if(q.assignment)options.assignment=q.assignment;
    if(!await decide(q,q.action,options))deny();
    if(q.assignment&&!await canReceive(q.id,q.assignment.toId))deny();
    return task;
  }
  return {workspace,details,authorize};
}
