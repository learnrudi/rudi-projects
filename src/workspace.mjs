import {readFileSync,writeFileSync,readdirSync,realpathSync,lstatSync,renameSync,unlinkSync,existsSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {homedir} from "node:os";
import {isAbsolute,join,resolve} from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {guardGroupedSave,workspaceTree} from "./workspace-tree.mjs";
import {guardFlatSave,initiativeTree} from "./initiative-tree.mjs";
import {documents,editDocument,setTaskDocument,documentReceipt} from "./workspace-documents.mjs";
import {taskReport} from "./task-manager.mjs";
import {requestProject} from "./request-project.mjs";
import {operationRoute} from "./workflows.mjs";
import {workflowTool} from "./workflow-tools.mjs";
import {editBrief,newPlan,saveTask,localFlows} from "./initiative-actions.mjs";
import {validatePlan,dropsSavedFields,enabled,putMember,memberTasks,updateTask,editSection,editLink,encodePlan,decodePlan,analytics,editRecord,recordFields,stages} from "./plan.mjs";

import {scheduledWeek,monday,localDay} from "./weekly.mjs";
import {planHasPrerequisites,prerequisiteKey,resolvePrerequisites} from "./prerequisites.mjs";
import {PrerequisiteError,confirmIdentity,ensureIdentity,folderIdentity,forgetDisks} from "./folder-identity.mjs";
import {addedPrerequisites,addingDependencies,dependencyLock,newDependencies,refuseCycles,waitingIndex} from "./prerequisite-checks.mjs";

const suffix=".rudi.json";
const valid=id=>typeof id==="string"&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
const hash=raw=>createHash("sha256").update(raw).digest("hex");
function apply(action,plan,args){
  if(action==="replace"){
    if(args.plan.type!==plan.type)throw Error("Cannot change plan type.");
    return validatePlan(args.plan);
  }
  if(Object.hasOwn(recordFields,action))return editRecord(plan,action,args[action]);
  if(action==="move"){
    const {prospectId,stage,nextAction,followUp}=args;
    const update={id:prospectId,stage};
    if(nextAction!==undefined)update.nextAction=nextAction;
    if(followUp!==undefined)update.followUp=followUp;
    return editRecord(plan,"prospect",update);
  }
  if(action==="brief")return editBrief(plan,args);
  if(action==="document")return editDocument(plan,args.document);
  if(action==="task_document")return setTaskDocument(plan,args);
  if(action==="link")return editLink(plan,args.link,args.operation,args.position);
  if(action==="section")return editSection(plan,args.name,args.previous);
  if(action==="member"){
    if(!args.member?.name)throw Error("Supply a member.");
    const old=plan.team.find(m=>m.name===args.previous);
    return putMember(plan,{...old,...args.member},args.previous);
  }
  if(action!=="task"||!args.task)throw Error("Unknown operation or missing task.");
  return saveTask(plan,args.task);
}
function collection(plan,action,args){
  const key=action==="pipeline"?"prospects":action;
  const items=plan[key];
  if(!enabled(plan,key)||!Array.isArray(items))throw Error("View unavailable for "+plan.type);
  const people=new Map(plan.prospects?.map(p=>[p.id,p]));
  const query=args.query?.toLowerCase();
  const filtered=items.filter(row=>{
    if(args.recordId&&args.recordId!==row.id)return false;
    for(const k of ["stage","wave","prospectId","status"])if(args[k]!==undefined&&args[k]!==row[k])return false;
    const p=people.get(row.prospectId);
    return !query||[...Object.values(row),p?.name,p?.company].join(" ").toLowerCase().includes(query);
  });
  const {offset=0,limit=10}=args;
  const result={total:filtered.length,offset,items:filtered.slice(offset,offset+limit)};
  if(action==="pipeline")result.stageCounts=Object.fromEntries(stages.map(s=>[s,filtered.filter(r=>r.stage===s).length]));
  return result;
}
// macOS exposes system temp directories through /var and /tmp aliases.
// No other directory component may redirect a plan to a different owner.
function checkedDirectory(directory){
  let path=resolve(directory);
  if(process.platform==="darwin")path=path.replace(/^\/(var|tmp)(?=\/|$)/,"/private/$1");
  if(realpathSync(path)!==path)throw Error("Unexpected link in project directory.");
  return path;
}

const notFound="That task can't be found. Check the project, the task and your access.";
function validFolder(folder){
  return typeof folder==="string" && isAbsolute(folder) && resolve(folder)===folder
    && !/[\u0000-\u001f]/u.test(folder);
}

function parseLocations(locations){
  if(!locations||typeof locations!=="object"||Array.isArray(locations))throw Error("Invalid project locations.");
  const routes=new Map();
  for(const [id,folder] of Object.entries(locations)){
    if(!valid(id)||!validFolder(folder))throw Error("Invalid project location.");
    routes.set(id,folder);
  }
  return routes;
}

// Count separators outside JSON string literals to detect collapsed duplicate keys.
function keyCount(raw){
  return raw.replace(/"(?:[^"\\]|\\.)*"/gu,"").split(":").length-1;
}

// Tree mode changes the layout only. Stop before a writer can drop fields
// or collapse duplicate keys in an unsupported record.
function checkRoundTrip(raw,encoded){
  if(keyCount(raw)!==keyCount(encoded)||!isDeepStrictEqual(JSON.parse(raw),JSON.parse(encoded)))
    throw Error("This initiative needs a compatible writer. No changes saved.");
}

function registeredLocations(root){
  const file=join(homedir(),".config","rudi-projects","locations.json");
  const stat=lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return new Map();
  if(!stat.isFile()||stat.size>1000000)throw Error("Invalid project index.");
  const raw=readFileSync(file,"utf8");
  const index=JSON.parse(raw);
  if(!index||typeof index!=="object"||Array.isArray(index))throw Error("Invalid project index.");
  // JSON.parse keeps the last duplicate key. Compare structural separators
  // outside string literals with the number of surviving keys in both levels.
  let keys=0;
  let selected=new Map();
  for(const [directory,locations] of Object.entries(index)){
    if(!validFolder(directory))throw Error("Invalid project workspace.");
    const routes=parseLocations(locations);
    keys+=routes.size+1;
    if(directory===root)selected=routes;
  }
  if(keys!==keyCount(raw))throw Error("Invalid project index: duplicate keys.");
  return selected;
}

// A router can index the server without a private folder. Resolve the
// host profile only on first use, then keep this session bound to its bytes.
export function hostWorkspace(){
  const file=join(homedir(),".config","rudi-projects","workspace.json");
  let bound,run;
  return (action,args)=>{
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.size>16384)throw Error("No valid project workspace configured.");
    const raw=readFileSync(file,"utf8");
    if(run){
      if(bound!==raw)throw Error("Project workspace changed. Reopen the workspace.");
    }else{
      const profile=JSON.parse(raw);
      if(!validFolder(profile?.directory)||typeof profile.registered!=="boolean"
        ||Object.keys(profile).length!==2||keyCount(raw)!==2){
        throw Error("Invalid project workspace profile.");
      }
      run=workspace(profile.directory,profile.registered?undefined:{});
      bound=raw;
    }
    return run(action,args);
  };
}

// A registered plan runs in its own folder. `selected` lets it reach the projects of the
// workspace the person opened, and nothing else.
export function workspace(directory,locations,selected){
  return openWorkspace(directory,locations,selected,false);
}

// Single-level compatibility mode. Never consult registrations or a host profile.
export function initiativeWorkspace(directory){
  return openWorkspace(directory,{},undefined,true);
}

// The selected root owns folder identity and cross-category dependencies.
export function groupedWorkspace(directory){
  return openWorkspace(directory,{},undefined,"workspace");
}

function openWorkspace(directory,locations,selected,layout){
  const root=checkedDirectory(directory);
  const opened=lstatSync(root,{bigint:true});
  if(!opened.isDirectory())throw Error("Expected a project directory.");
  const routes=locations===undefined?registeredLocations(resolve(directory)):parseLocations(locations);
  // Keep the selected directory identity for the lifetime of the editor/MCP session.
  const targets=new Map();
  const grouped=layout==="workspace";
  const tree=grouped?workspaceTree(root):layout?initiativeTree(root):null;
  const planFile=id=>{
    const flat=join(root,id+suffix);
    return tree?tree.file(id,flat):flat;
  };
  const lockFile=id=>{
    const base=join(root,id+suffix);
    return tree?tree.lock(id,base):base+".lock";
  };
  const projects=selected??((action,args)=>run(action,args));
  // Tasks this session has seen saved. Undo can bring one back that other projects wait for.
  const seen=new Set();
  function load(id){
    const file=planFile(id);
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>4000000)throw Error("Invalid plan file.");
    const raw=readFileSync(file,"utf8");
    const {plan}=decodePlan(raw,id);
    if(grouped)tree.verify(id,plan.type);
    if(tree)checkRoundTrip(raw,encodePlan(plan,id));
    return {id,revision:hash(raw),plan};
  }
  function read(id){
    const saved=load(id);
    const plan=scheduledWeek(saved.plan,monday(localDay()));
    remember(id,plan);
    return {...saved,plan};
  }
  function remember(id,plan){
    for(const task of plan.tasks)seen.add(id+"/"+task.id);
  }
  // A folder that is unconfirmed or has a damaged ID file cannot vouch for its projects.
  function folderId(){
    try{
      const identity=folderIdentity(root);
      return identity?.confirmed?identity.id:null;
    }catch(error){
      if(error instanceof PrerequisiteError)return null;
      throw error;
    }
  }
  // The saved file and folder ID of one project. No links are followed from here.
  function source(id,settled){
    const found={workspace:folderId(),plan:null};
    if(settled&&addingDependencies(lockFile(id)))
      throw new PrerequisiteError("Another project in this chain is being saved. Try again.");
    try{return {...found,...load(id)}}
    catch(error){if(error.code==="ENOENT")return found;throw error}
  }
  // One answer reads each project once, now. Nothing is cached between answers.
  function reader(){
    const sources=new Map();
    return ({workspace,project,task})=>{
      if(!sources.has(project)){
        const checkedAt=new Date().toISOString();
        let found=null;
        try{found={...projects("source",{id:project}),checkedAt}}catch{ /* Unavailable. The reason stays private. */ }
        sources.set(project,found);
      }
      const found=sources.get(project);
      const item=found?.plan&&found.workspace===workspace&&found.plan.tasks.find(t=>t.id===task);
      if(!item||item.retired)return;
      const {name,kind,status,assignee,start,end}=item;
      return {projectName:found.plan.name,name,kind,status,owner:assignee,start,due:end,revision:found.revision,checkedAt:found.checkedAt};
    };
  }
  // `mark` announces a dependency change to other saves before their plans are read.
  function checkDependencies(id,before,after,mark){
    if(!planHasPrerequisites(after))return;
    const read=reader();
    for(const ref of addedPrerequisites(before,after)){
      if(ref.project===id)throw new PrerequisiteError("Use needs for a task in the same project.");
      if(!read(ref))throw new PrerequisiteError(notFound);
    }
    const changed=newDependencies(before,after);
    if(!changed.length)return;
    mark?.();
    const loaded=new Map();
    refuseCycles({id,before,after,changed,known:taskId=>seen.has(id+"/"+taskId),workspace:folderId(),
      load(project){
        if(!loaded.has(project)){
          let found=null;
          try{
            const {workspace,plan}=projects("source",{id:project,settled:true});
            if(workspace&&plan)found={workspace,index:waitingIndex(plan)};
          }catch(error){if(error instanceof PrerequisiteError)throw error}
          loaded.set(project,found);
        }
        return loaded.get(project);
      }});
  }
  function prerequisites(id,taskId){
    const {plan,revision}=read(id),report=taskReport(plan,new Date(),reader());
    if(taskId!==undefined&&!plan.tasks.some(t=>t.id===taskId))throw Error("Unknown task ID.");
    const chosen=key=>taskId===undefined||taskId===key;
    const tasks=report.tasks.filter(t=>t.prerequisites&&chosen(t.id))
      .map(({id,name,status,start,end,ready,prerequisites})=>({id,name,status,start,end,ready,prerequisites}));
    // Links are saved once, on the dependent task. Look through the projects this session
    // can read and leave the others out without a trace.
    const here=folderId(),dependents=[];
    if(here)for(const row of projects("list")){
      if(row.error||row.id===id)continue;
      let other=null;
      try{other=projects("source",{id:row.id}).plan}catch{ /* Left out, like any project that can't be read. */ }
      for(const {id:key,name,status,start,end,prerequisites:saved=[]} of other?.tasks?.filter(t=>!t.retired)??[])
        for(const ref of saved)if(ref.workspace===here&&ref.project===id&&chosen(ref.task))
          dependents.push({project:row.id,projectName:other.name,id:key,name,status,start,end,prerequisite:ref.task});
    }
    return {id,revision,checkedAt:report.checkedAt,tasks,dependents};
  }
  // Opening a project in the picker gives its folder an ID if it has none.
  function choices(id,project){
    let found=null;
    if(valid(project)&&project!==id)try{found=projects("source",{id:project})}catch{ /* Reported as not found. */ }
    if(!found?.plan)throw new PrerequisiteError("That project can't be read. Choose it again or check your access.");
    return {workspace:projects("identify",{id:project}),project,projectName:found.plan.name,revision:found.revision,
      tasks:found.plan.tasks.filter(t=>!t.retired).map(({id:key,name,group,kind,status,assignee,start,end})=>({id:key,name,group,kind,status,owner:assignee,start,due:end}))};
  }
  function assigned(plan,name){
    const tasks=memberTasks(plan,name);
    if(!planHasPrerequisites(plan))return tasks;
    const report=new Map(taskReport(plan,new Date(),reader()).tasks.map(t=>[t.id,t]));
    return tasks.map(({hiddenPrerequisites,...task})=>{
      const {prerequisites,waitingFor,ready}=report.get(task.id);
      return prerequisites?{...task,prerequisites,waitingFor,ready}:task;
    });
  }
  function changePrerequisite(id,plan,{taskId,prerequisite,operation="add"}){
    const task=plan.tasks.find(t=>t.id===taskId);
    if(!task)throw Error("Unknown task ID.");
    const saved=task.prerequisites??[];
    const save=change=>updateTask(plan,{...task,...change});
    if(operation==="remove-unavailable"){
      const read=reader(),kept=saved.filter(ref=>read(ref));
      return kept.length===saved.length&&!task.hiddenPrerequisites?plan:save({prerequisites:kept,hiddenPrerequisites:undefined});
    }
    const {project,task:target}=prerequisite??{};
    if(!project||!target)throw Error("Choose a project and a task in it.");
    const matches=ref=>ref.project===project&&ref.task===target;
    if(operation==="remove")return saved.some(matches)?save({prerequisites:saved.filter(ref=>!matches(ref))}):plan;
    if(operation!=="add")throw Error("Unknown operation.");
    if(project===id)throw new PrerequisiteError(target===taskId?"A task can't depend on itself.":"Use needs for a task in the same project.");
    let found;
    try{found=projects("source",{id:project})}catch{throw new PrerequisiteError(notFound)}
    if(!found.plan?.tasks.some(t=>t.id===target&&!t.retired))throw new PrerequisiteError(notFound);
    const ref={workspace:projects("identify",{id:project}),project,task:target};
    return saved.some(item=>prerequisiteKey(item)===prerequisiteKey(ref))?plan:save({prerequisites:[...saved,ref]});
  }
  return function execute(action,args={}){
    if(!selected)forgetDisks();
    const current=lstatSync(checkedDirectory(root),{bigint:true});
    if(current.dev!==opened.dev||current.ino!==opened.ino){
      throw Error("Project workspace changed. Reopen the workspace.");
    }
    if(locations===undefined&&!isDeepStrictEqual(routes,registeredLocations(resolve(directory)))){
      throw Error("Project registration changed. Reopen the workspace.");
    }
    return run(action,args);
  };
  function run(action,args){
    if(action==="confirm-folder")return confirmIdentity(root,args.as);
    if(action==="operations_discover"){
      const items=[];
      for(const row of run("list",{})){
        if(row.type!=="role")continue;
        const {plan}=run("read",{id:row.id});
        for(const flow of plan.automation?.workflows??[])items.push(operationRoute(row.id,plan.name,flow));
      }
      const offset=args.offset??0;
      return {offset,total:items.length,items:items.slice(offset,offset+20)};
    }
    if(action==="list"){
      const direct=grouped?[]:readdirSync(root).filter(f=>f.endsWith(suffix))
        .map(f=>f.slice(0,-suffix.length)).filter(valid);
      if(tree)direct.push(...tree.ids(valid));
      return [...new Set([...direct,...routes.keys()])].sort().map(id=>{
        try{
          const {plan,revision}=run("read",{id});
          return {id,name:plan.name,type:plan.type,revision};
        }catch{
          return {id,error:tree||routes.has(id)?"Unavailable or duplicate project location":"Unreadable plan"};
        }
      });
    }
    const {id}=args;
    if(routes.has(id)){
      if(lstatSync(join(root,id+suffix),{throwIfNoEntry:false}))throw Error("Duplicate project location.");
      // The editor treats ENOENT as a request for a blank plan. A missing
      // registration target must never turn navigation into creation.
      if(action==="initialize"||action==="create"){
        throw Error("Registered plan unavailable for creation. Use its direct folder explicitly.");
      }
      try{
        if(!targets.has(id))targets.set(id,workspace(routes.get(id),{},projects));
        return targets.get(id)(action,args);
      }
      catch(error){
        if(error.code==="ENOENT")throw Error("Registered plan unavailable.");
        throw error;
      }
    }
    if(!valid(id))throw Error("Use a short lowercase plan ID with letters, digits or hyphens.");
    if(action==="read")return read(id);
    const flow=workflowTool(action);
    if(flow?.annotations.readOnlyHint){
      const {plan,revision}=read(id);
      return {id,revision,...localFlows(plan,action,args)};
    }
    if(action==="source")return source(id,args.settled);
    if(action==="identify")return ensureIdentity(root);
    if(action==="resolve")return resolvePrerequisites(args.plan,reader());
    if(action==="report"){
      const {plan,revision}=read(id);
      // A reporting-only session must not learn that another project exists.
      return {id,revision,...taskReport(plan,new Date(),args.isolated?undefined:reader())};
    }
    if(action==="prerequisites")return prerequisites(id,args.taskId);
    // The local editor's picker and its check before saving. Agents use the tools instead.
    if(action==="reads"){
      const lookup=reader(),refs=new Map(read(id).plan.tasks.flatMap(t=>t.prerequisites??[]).map(ref=>[prerequisiteKey(ref),ref]));
      return {reads:[...refs.values()].flatMap(ref=>{
        const {checkedAt,...found}=lookup(ref)??{};
        return checkedAt?[{...ref,...found}]:[];
      })};
    }
    // A page can open a source only through a link saved in this plan, and only while the
    // source can be read.
    if(action==="linked"){
      const key=prerequisiteKey(args.ref);
      return read(id).plan.tasks.some(t=>t.prerequisites?.some(ref=>prerequisiteKey(ref)===key))&&!!reader()(args.ref);
    }
    if(action==="other-projects")
      return {projects:projects("list").filter(row=>!row.error&&row.id!==id).map(({id:key,name})=>({id:key,name}))};
    if(action==="choices")return choices(id,args.project);
    if(action==="check"){
      const current=args.revision===null?null:read(id);
      if(current&&args.revision!==current.revision)throw new PrerequisiteError("This plan changed elsewhere. Save a copy, then reload.");
      const next=current?apply("replace",current.plan,args):validatePlan(args.plan);
      checkDependencies(id,current?.plan,next);
      if(!args.undo||!current)return {ok:true};
      // Before deleting work, say whether Undo could save it again.
      try{checkDependencies(id,next,current.plan)}
      catch(error){
        if(error instanceof PrerequisiteError)return {ok:true,undo:false};
        throw error;
      }
      return {ok:true,undo:true};
    }
    if(["analytics","prospects","pipeline","sequences","deliverables"].includes(action)){
      const {plan,revision}=read(id);
      return {id,revision,...(action==="analytics"?analytics(plan):collection(plan,action,args))};
    }
    if(action==="documents"||action==="connections"){
      const {plan,revision}=read(id);
      return action==="documents"?{id,revision,...documents(plan,args)}:
        {id,revision,connections:plan.connections??{connectors:"",sources:""}};
    }
    if(action==="inbox"){
      const {plan,revision}=read(id);
      const member=plan.team.find(m=>m.name===args.name);
      if(!member)throw Error("Unknown member.");
      return {id,revision,member,objective:plan.objective,tasks:assigned(plan,member.name),owned:["deliverables","prospects"].flatMap(k=>enabled(plan,k)?plan[k]:[]).filter(r=>r.owner===member.name).map(r=>({id:r.id,name:r.name}))};
    }
    if(grouped&&action==="create"){
      const plan=newPlan(args);
      const raw=encodePlan(plan,id);
      if(Buffer.byteLength(raw)>4000000)throw Error("Plan exceeds 4 MB.");
      tree.create(id,plan.type,raw);
      return load(id);
    }
    if(tree&&(action==="create"||action==="initialize"))throw Error("This mode only edits existing plans. Use create with --workspace-tree for new initiatives.");
    // Guarded trees reserve the legacy lock. All supported writers use lockFile.
    const base=join(root,id+suffix),lock=lockFile(id),tmp=base+"."+randomUUID();
    writeFileSync(lock,"saving",{flag:"wx",mode:0o600});
    try{
      if(!tree){
        guardFlatSave(root,id);
        guardGroupedSave(root,id);
      }
      const file=planFile(id);
      let plan,before,workflowReply;
      if(action==="create"||action==="initialize"){
        if(lstatSync(file,{throwIfNoEntry:false}))throw Error("Plan already exists.");
        plan=action==="initialize"?validatePlan(args.plan):newPlan(args);
      }else{
        const current=read(id);
        if(args.revision!==current.revision)throw Error("Plan changed. Read again before saving.");
        before=current.plan;
        if(action==="replace"&&dropsSavedFields(before,args))
          throw Error("This plan has linked documents, initiative connections, task sources or task planning data. Reopen it with an updated editor.");
        if(flow){
          const {next,...reply}=localFlows(before,action,args);
          plan=next;
          workflowReply=reply;
        }else plan=action==="prerequisite"?changePrerequisite(id,before,args):apply(action,before,args);
        if(tree&&action==="replace")checkRoundTrip(JSON.stringify(args.plan),JSON.stringify(plan));
        if(plan===before&&action==="task_document")
          return {id,revision:current.revision,changed:false,document:documentReceipt(plan,args)};
        if(plan===before)return {id,revision:current.revision,changed:false,plan};
      }
      checkDependencies(id,before,plan,()=>writeFileSync(lock,dependencyLock()));
      const raw=encodePlan(plan,id);
      if(Buffer.byteLength(raw)>4000000)throw Error("Plan exceeds 4 MB.");
      if(action==="runs_update"&&args.action==="promote"){
        const record=plan.automation.runs.find(r=>r.id===args.runId);
        const destination=record.project.id;
        if(!valid(destination)||routes.has(destination))throw Error("Invalid target for promotion.");
        const draft=requestProject(before,record,id);
        if(grouped)tree.create(destination,"project",encodePlan(draft,destination));
        else run("initialize",{id:destination,plan:draft});
      }
      if(tree)planFile(id); // Recheck the pinned destination before publishing.
      writeFileSync(tmp,raw,{flag:"wx",mode:0o600});
      renameSync(tmp,file);
      remember(id,plan);
      const revision=hash(raw);
      if(workflowReply)return {id,revision,...workflowReply};
      if(action==="document"||action==="task_document")
        return {id,revision,changed:revision!==args.revision,document:documentReceipt(plan,args)};
      if(action==="move"||Object.hasOwn(recordFields,action)){
        const list=plan[action==="move"?"prospects":action+"s"];
        const key=action==="move"?args.prospectId:args[action].id;
        return {id,revision,record:key?list.find(r=>r.id===key):list.at(-1)};
      }
      return {id,revision,...(action==="prerequisite"?{changed:true}:{}),plan};
    }finally{
      if(existsSync(tmp))unlinkSync(tmp);
      unlinkSync(lock);
    }
  }
}
