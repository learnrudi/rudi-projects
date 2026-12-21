// An explicit, server-provisioned audience is the upper bound. Team can
// narrow it or restore a member within it, never enroll a new principal.
import {isDeepStrictEqual} from "node:util";

const areas=["overview","team","tasks","gantt","deliverables","analytics","library"];
const rank=["hidden","view","edit"];
const fields={project:["name","summary"],team:["name","description"],
  deliverable:["title","body"],report:["settings"],file:["name"]};
const taskFields=["title","description","state","start","due"];
const permits=(max,value)=>rank.includes(value)&&rank.indexOf(value)<=rank.indexOf(max);

export function limitsFor(source,internal){
  return Object.fromEntries(areas.map(tab=>{
    const level=source.limits?.[tab];
    const max=!internal?(["overview","tasks","gantt"].includes(tab)?"view":"hidden"):
      source.role==="owner"&&tab==="team"?"edit":
      source.role==="viewer"||!["tasks","gantt"].includes(tab)?"view":"edit";
    return [tab,permits(max,level)?level:rank.includes(level)?max:"hidden"];
  }));
}

export function checkGrant(entry,grant){
  if(!entry||!grant||!grant.tabs||Object.keys(grant.tabs).length!==areas.length||
    !areas.every(k=>permits(entry.limits[k],grant.tabs[k]))||
    !areas.some(k=>grant.tabs[k]!=="hidden"))return false;
  const {tabs,edit,comments,until}=grant;
  const editable=entry.internal&&entry.role!=="viewer"&&tabs.tasks==="edit";
  return typeof edit==="boolean"&&(!edit||editable)&&
    (comments==="none"||entry.internal&&tabs.tasks!=="hidden"&&
      (comments==="read"||comments==="post"&&editable))&&
    (until===null||editable&&entry.role==="editor"&&Number.isSafeInteger(until)&&until>0);
}

export function projectMembers(project,state,people){
  const members=new Map();
  for(const member of project.members){
    const source=state.audience[member.id];
    if(!people.has(member.id)||!source||source.role!==member.role)continue;
    const internal=people.get(member.id)===true&&source.internal===true;
    const limits=limitsFor(source,internal);
    const entry={id:member.id,name:member.name,role:member.role,source,internal,limits};
    const grant=state.grants[member.id];
    entry.grant=checkGrant(entry,grant)?grant:null;
    members.set(member.id,entry);
  }
  return members;
}

export function collaborationLoader(scope,project,state,members,actorId,binding){
  const revision=state.revision;
  const byId=new Map(project.tasks.map(t=>[t.id,t]));
  const ownerId=state.owner_id;
  const user=id=>members.get(id);
  function visible(entry,id){
    if(!entry?.grant||!Array.isArray(entry.source.tasks))return false;
    const seen=new Set();
    while(id){
      const task=byId.get(id);
      if(!task||seen.has(id)||!entry.source.tasks.includes(id)||(!entry.internal&&!task.clientVisible))return false;
      seen.add(id);
      id=task.parentId;
    }
    return seen.size>0;
  }
  const load=async(db,context)=>{
    const {taskId,actorId:id}=context;
    const entry=user(id);
    if(!isDeepStrictEqual(context.scope,scope)||!visible(entry,taskId))return null;
    const {internal,grant}=entry;
    const {tabs:limits,edit,comments,until}=grant;
    const actions=["resource.read"];
    if(edit)actions.push("task.update");
    if(comments!=="none")actions.push("task.comment.read");
    if(comments==="post")actions.push("task.comment.post");
    const delegation=until?{scope,ownerId,editorId:id,active:true,expiresAt:until}:undefined;
    if(id===ownerId||delegation)actions.push("task.reassign");
    const targets=[...members.values()].filter(m=>visible(m,taskId)&&m.grant.tabs.tasks!=="hidden")
      .map(m=>({scope,taskId,kind:"human",id:m.id,active:true,taskVisible:true}));
    return {scope,taskId,actorId:id,visible:true,internal,revision,limits,actions,targets,delegation,
      readable:internal?taskFields:["title","state","start","due"],writable:edit?taskFields:[]};
  };
  load.resource=async(db,context)=>{
    const {actorId:id,resource}=context;
    const entry=user(id);
    if(!entry?.grant||!isDeepStrictEqual(context.scope,scope))return null;
    const {kind}=resource;
    if(kind==="project"?resource.id!==scope.projectId:
       kind==="team"?!user(resource.id)?.grant:
       !Array.isArray(entry.source[kind])||!entry.source[kind].includes(resource.id))return null;
    if(!fields[kind])return null;
    const readable=entry.internal?fields[kind]:["name"];
    return {scope,actorId:id,resource,policyRevision:revision,current:true,sourceAllowed:true,
      limits:entry.grant.tabs,actions:["resource.read"],readable};
  };
  load.rows=async(db,context)=>{
    if(context.actorId!==actorId||!isDeepStrictEqual(context.scope,scope))return [];
    if(context.kind==="team")return [...members.values()].filter(m=>m.grant)
      .map(m=>({...context,id:m.id,name:m.name,description:m.role}));
    return binding.rows?binding.rows(db,context):[];
  };
  load.record=event=>binding.recordDecision(event,{scope,requestedBy:actorId});
  return load;
}
