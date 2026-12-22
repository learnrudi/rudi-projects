// Fictional authority and records. Use the sibling Connectors implementation
// for decisions so this test cannot create a second policy in Projects.
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";
import {join} from "node:path";
const root=process.argv[2];
const load=file=>import(pathToFileURL(join(root,file)).href);
const {ProjectAuthorizationService}=await load("apps/api/src/services/project-authorization.ts");
const {isProjectAuthorizationDecision}=await load("packages/app-contract/dist/project-authorization.js");
const scope={tenantId:"orchard",workspaceId:"demo",projectId:"spring"};
const resource={kind:"task",id:"issue"};
const tabs={overview:"view",team:"view",gantt:"edit",tasks:"edit",deliverables:"hidden",analytics:"hidden",library:"hidden"};
const names={viewer:"Maya Park",editor:"Alex Hill",designated:"Jordan Li",owner:"Robin Bell",agent:"Research assistant",second:"Design assistant",partner:"Partner",guest:"Guest"};
const person=id=>({id,name:names[id]});
const keys=["title","description","state","start","due"];
const expiresAt=Date.now()+3600000;
const grant={scope,active:true,expiresAt};
const actor=id=>id==="agent"?{kind:"digital_coworker",id,organizationAgentId:"org",workspaceAgentId:"workspace",
  assignmentId:"assigned",taskId:"issue",supervisorId:"owner",sponsorId:"owner",mandateId:"mandate"}:{id,kind:"human"};
function setup(facts){
  return {actor:"owner",revision:8,policy:3,supervised:[],owners:["viewer","editor"],history:[{event:"created"}],
    fields:{title:"Review the launch brief",description:"Review the latest draft.",state:"Planned",start:"2027-02-10",due:"2027-02-12"},
    comments:[{author:names.editor,at:"2027-02-01T12:00:00Z",text:"Private review copy."}],...facts};
}
let db=setup();
function target(id,who){
  const base={id,scope,active:db.inactive!==id,taskId:resource.id};
  if(!["agent","second"].includes(id))return {...base,kind:"human",taskVisible:true};
  const supervision=db.supervised.includes(id)?{...grant,agentId:id,supervisorId:"owner",actorId:who}:undefined;
  return {...base,kind:"digital_coworker",staffed:true,supervisorActive:true,supervisorId:"owner",supervision};
}
function resolve(request){
  const principal=request.principal;
  const who=principal.id;
  if(!names[who]||db.revoked===who||db.hidden===who)return null;
  const actions=["resource.read","task.update","task.comment.read","task.comment.post","task.reassign"].filter(a=>a!==db.deny);
  const role=["owner","viewer"].includes(who)?who:who==="designated"?"editor":who==="editor"?"editor":"viewer";
  const permission={internal:!["partner","guest","agent"].includes(who),revision:db.revision,ownerId:"owner",assigneeIds:db.owners,
    targets:["viewer","editor","designated","owner","agent","second"].map(id=>target(id,who)),
    delegation:{...grant,ownerId:"owner",editorId:"designated",active:!db.withdrawn}};
  const limits={...tabs,gantt:db.gantt??"edit"};
  const f={scope,resource,principal,policyRevision:db.policy,current:true,sourceAllowed:true,actions,
    readable:keys,writable:keys.filter(k=>k!==db.locked),limits,taskPermissions:permission};
  if(who!=="agent")return {...f,member:{role,overrides:{}}};
  return {...f,execution:{enabled:true,assignmentActive:true,ownerActive:true,supervisorActive:true,
    sponsorAuthorized:true,withinLimits:true,mandate:{request,active:true,expiresAt}}};
}
const auth=new ProjectAuthorizationService({resolve:async r=>resolve(r),record:async()=>{}});
async function decide(q,action,options={},who=db.actor){
  const principal=actor(who);
  const req={version:1,mode:"enforce",scope,resource,principal,via:q.via,policyRevision:q.policyRevision,action,fields:[],...options};
  if(q.previewAs)Object.assign(req,{mode:"preview",previewAs:q.previewAs});
  const result=await auth.decide({...principal,...scope,readOnly:false},req);
  if(!isProjectAuthorizationDecision(result))throw Error("Unexpected contract version");
  return result;
}
const ok=decision=>decision.decision==="allow";
async function details(q,who=db.actor){
  if(q.id!==resource.id)return null;
  const read=await decide(q,"resource.read",{},who);
  if(!ok(read))return null;
  const fields=Object.fromEntries(read.access.readableFields.map(key=>[key,db.fields[key]]));
  const taskRevision=db.revision;
  const item={id:q.id,taskRevision,fields,assignees:db.owners.map(person),"resource.read":read,targets:[]};
  const access=await decide(q,"task.comment.read",{},who);
  if(ok(access)){
    item["task.comment.read"]=access;
    item.comments=db.comments;
    item["task.comment.post"]=await decide(q,"task.comment.post",{taskRevision},who);
  }
  for(const fromId of db.owners.length?db.owners:[null]){
    for(const toId of ["owner","viewer","editor","designated","agent","second"]){
      if(db.owners.includes(toId))continue;
      const decision=await decide(q,"task.reassign",{taskRevision,assignment:{fromId,toId}},who);
      if(ok(decision))item.targets.push({fromId,toId,name:names[toId],type:["agent","second"].includes(toId)?"agent":"human",decision});
    }
  }
  return item;
}

async function accessList(q){
  const list=[];
  for(const id of ["viewer","editor","designated","partner","owner"]){
    const item=await details(q,id);
    const actions=[];
    for(const key of ["task.comment.read","task.comment.post"])if(item?.[key]&&ok(item[key]))actions.push(key);
    if(item?.targets.length)actions.push("task.reassign");
    list.push({...person(id),preview:true,grants:item?[{taskId:q.id,actions}]:[],
      ...(id==="designated"&&!db.withdrawn?{delegationLabel:"Designated by Robin Bell for Spring launch."}:{})});
  }
  return list;
}
async function workspace(){
  const q={id:"issue",via:"tasks",policyRevision:db.policy};
  const d=await decide(q,"resource.read");
  if(!ok(d)||Object.values(d.access.tabs).every(level=>level==="hidden"))return null;
  const f=db.fields;
  const task={id:q.id,name:f.title,group:"Launch",status:f.state,start:f.start,end:f.due,needs:[],kind:"work",
    lead:"",assignee:db.owners.map(id=>names[id]).join(", ")};
  const plan={name:"Spring launch",month:"2026-12",type:"project",tasks:[task],team:["viewer","editor","designated","owner"].map(id=>
    ({...person(id),role:id==="editor"?"Project owner":"Design",type:"human"}))};
  const result={tabs:d.access.tabs,policyRevision:db.policy,plan,label:"Orchard · Local rehearsal"};
  if(db.actor==="owner")result.accessList=await accessList(q);
  return result;
}

// Requests run serially under one synthetic writer. All field and assignment
// decisions run before changing the revision, comments, task or audit history.
async function save(q){
  if(q.id!==resource.id||q.previewAs||q.taskRevision!==db.revision||q.policyRevision!==db.policy)return null;
  const post=q.action==="task.comment.post";
  const transfer=q.action==="task.reassign";
  if(!post&&!transfer&&q.action!=="task.update")return null;
  const permitted=["action","id","via","policyRevision","taskRevision",...(post?["text"]:transfer?["changes","assignment"]:["changes"])];
  if(Object.keys(q).some(k=>!permitted.includes(k)))return null;
  if(post&&(typeof q.text!=="string"||!q.text.trim()||q.text.length>2000))return null;
  const changes=q.changes??{};
  const fields=Object.keys(changes);
  const options={fields};
  if(post||transfer)options.taskRevision=q.taskRevision;
  if(transfer)options.assignment=q.assignment;
  if(!ok(await decide(q,q.action,options)))return null;
  const data={...db.fields,...changes};
  if(!data.title.trim()||data.start>data.due||data.start<"2026-12-01"||data.due>"2027-02-28")return null;
  const owners=[...db.owners];
  if(transfer){
    const {fromId,toId}=q.assignment;
    if(fromId===null)owners.push(toId);
    else owners[owners.indexOf(fromId)]=toId;
  }
  const history=[...db.history,{actor:db.actor,event:q.action,assignment:q.assignment}];
  const comments=post?[...db.comments,{author:names[db.actor],at:new Date().toISOString(),text:q.text}]:db.comments;
  db={...db,owners,history,comments,fields:data,revision:db.revision+1};
  return {saved:true,workspace:await workspace()};
}
async function reply(line){
  if(line.reset){db=setup(line.reset);return true}
  if(line.change){Object.assign(db,line.change);return true}
  if(line.inspect)return db;
  const q=line.request;
  if(q.action==="workspace")return workspace();
  if(q.action==="details")return details(q);
  return save(q);
}
for await(const line of createInterface({input:process.stdin})){
  console.log(JSON.stringify(await reply(JSON.parse(line))));
}
