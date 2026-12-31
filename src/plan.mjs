import {validFlowData} from "./workflows.mjs";
import {DAY,iso,bounds,statuses,kinds,singleDay,sectionNames,contrast,memberTasks,taskPriorities,activeTasks} from "./display.mjs";
export {bounds,statuses,kinds,singleDay,sectionNames,memberTasks,taskPriorities};
import {scheduleFields,reviewStats,workBounds} from "./weekly.mjs";
import {hasPrerequisites,prerequisiteFields,planHasPrerequisites} from "./prerequisites.mjs";

function clean(value,label,limit,required=true) {
  if (typeof value !== "string" || value.length > limit || /[\x00-\x1f]/.test(value) || (required && !value.trim()))
    throw Error("Enter a valid " + label + " (up to " + limit + " characters).");
  return value.trim();
}
// Selected labels are durable task context even when the Settings catalog changes.
function connectionLabels(setup){
  if(!setup||typeof setup!=="object"||Array.isArray(setup)||
      Object.keys(setup).some(key=>!["connectors","sources"].includes(key)))
    throw Error("Invalid initiative connections.");
  const connectors=clean(setup.connectors??"","connectors",600,false);
  const sources=clean(setup.sources??"","data sources",600,false);
  if(connectors||sources)return {connectors,sources};
}
export const planTypes=["project","campaign","role"];
// Files without explicit capabilities retain their original template behavior.
export function capabilitiesFor(plan){
  return plan.capabilities??(plan.type==="campaign"?["outreach"]:["deliverables"]);
}
export function enabled(plan,key){
  return capabilitiesFor(plan).includes(key==="deliverables"?"deliverables":"outreach");
}
function checkedCapabilities(type,values){
  if(!Array.isArray(values)||!values.length||new Set(values).size!==values.length||
      values.some(v=>!["deliverables","outreach"].includes(v))||type==="role"&&!values.includes("deliverables"))
    throw Error("Choose valid plan tools.");
  return ["deliverables","outreach"].filter(v=>values.includes(v));
}
export function withCapabilities(plan,tools){
  const capabilities=checkedCapabilities(plan.type,tools);
  const next={...plan,capabilities};
  if(plan.tabs){
    // Keep custom order and the visibility of dormant tools for later use.
    const added=builtInTabs(next).filter(tab=>!plan.tabs.some(old=>old.id===tab.id));
    next.tabs=[...plan.tabs,...added];
  }
  for(const key of ["deliverables","prospects","sequences"]){
    if(!enabled(next,key)&&next[key]?.length===0)delete next[key];
  }
  return validatePlan(next);
}
const managerTitles={project:"Project Manager",campaign:"Campaign Manager",role:"Operations Manager"};
const legacyTitle="Initiative Manager";
function managerRole(title,supervisor){
  return title+" · "+(supervisor?"Adaptive team review":"Setup required");
}
function hasManagerSkill(member){
  return member.type==="agent"&&member.skills?.split(" · ").includes("rudi-initiative-manager");
}
function defaultManager(member,type){
  return hasManagerSkill(member) &&
    (member.name===managerTitles[type] || member.name===legacyTitle) &&
    [managerRole(member.name,true),managerRole(member.name,false)].includes(member.role);
}
// Creation and validation must stay separate. Opening an existing plan never
// adds an agent, chooses a human, or changes a stored assignment.
export function createPlan(name,month,type="project",supervisor){
  const plan=emptyPlan(name,month,type),title=managerTitles[type];
  let owner="";
  if(supervisor!==undefined){
    owner=clean(supervisor,"human supervisor",100);
    if(owner.includes(",")||[legacyTitle,title].some(t=>t.toLowerCase()===owner.toLowerCase()))
      throw Error("Choose a distinct human supervisor.");
    plan.team.push({type:"human",name:owner,role:"Accountable owner"});
  }
  plan.team.push({
    type:"agent",name:title,supervisor:owner,
    role:managerRole(title,owner),
    skills:"rudi-initiative-manager",connectors:"",
    context:"Reconcile the team with verified work on this initiative. Reuse matching expertise and distinguish recurring from occasional needs. Contributors can combine roles.",
    permissions:"A profile grants no access, execution or approval. Confirm supervision, scope and an authorized host before review. No automatic assignments."
  });
  return plan;
}
function emptyPlan(name,month,type="project"){
  if(!planTypes.includes(type)) throw Error("Unknown plan type.");
  bounds({month});
  return {name:clean(name,"project name",90),month,type,objective:"",strategy:"",target:"",team:[],tasks:[],...(type==='campaign'?{prospects:[],sequences:[]}:{deliverables:[],tabs:defaultTabs(type)})};
}
// Retirement is independent of progress. A restored task resumes its saved state.
function retirementRecord(value,restored=false){
  const timestamp=at=>{
    if(typeof at!=="string"||!Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at)
      throw Error("Invalid retirement date.");
    return at;
  };
  const record={reason:clean(value?.reason,"retirement reason",600),by:clean(value?.by,"name",100),at:timestamp(value?.at)};
  if(value.replacementId!==undefined){
    if(typeof value.replacementId!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(value.replacementId))
      throw Error("Choose a valid replacement task.");
    record.replacementId=value.replacementId;
  }
  if(restored)record.restoredAt=timestamp(value.restoredAt);
  return record;
}

function taskPlanningFields(task){
  const fields={};
  if(task.priority!==undefined){
    if(!taskPriorities.includes(task.priority))throw Error("Choose a valid task priority.");
    if(task.priority!=="Normal")fields.priority=task.priority;
  }
  if(task.retired!==undefined)fields.retired=retirementRecord(task.retired);
  if(task.retirementHistory!==undefined){
    if(!Array.isArray(task.retirementHistory))throw Error("Invalid retirement history.");
    if(task.retirementHistory.length)fields.retirementHistory=task.retirementHistory.map(entry=>retirementRecord(entry,true));
  }
  return fields;
}

function checkRetirements(index){
  for(const task of index.values()){
    if(task.retired){
      const replacement=task.retired.replacementId;
      if(replacement&&(replacement===task.id||!index.has(replacement)))throw Error("Keep the replacement task linked.");
      continue;
    }
    if(index.get(task.parentId)?.retired)throw Error("Move or retire active subtasks first, or restore their parent.");
    if(task.needs.some(id=>index.get(id)?.retired))throw Error("Update dependencies first. Active work cannot depend on a retired task.");
  }
}

export function retirementBlockers(tasks,id){
  return tasks.filter(t=>!t.retired&&(t.parentId===id||t.needs.includes(id)));
}

export function changeRetirement(plan,id,{retireReason,retiredBy,replacementId,restore}){
  const task=plan.tasks.find(t=>t.id===id);
  if(!task)throw Error("Choose an existing task.");
  const next={...task},at=new Date().toISOString();
  if(restore===true){
    if(!task.retired||[retireReason,retiredBy,replacementId].some(v=>v!==undefined))
      throw Error("Restore a retired task separately.");
    next.retirementHistory=[...(task.retirementHistory??[]),{...task.retired,restoredAt:at}];
    delete next.retired;
  }else{
    if(restore!==undefined||task.retired)throw Error("Choose an active task to retire.");
    const blockers=retirementBlockers(plan.tasks,id);
    if(blockers.length)throw Error("Review dependent tasks and subtasks first. Move or retire them before continuing.");
    if(replacementId!==undefined&&!plan.tasks.some(t=>t.id===replacementId&&t.id!==id&&!t.retired))
      throw Error("Choose a different active replacement task.");
    next.retired=retirementRecord({reason:retireReason,by:retiredBy,at,replacementId});
  }
  return validatePlan({...plan,tasks:plan.tasks.map(t=>t===task?next:t)});
}

function validateTask(task,from,to,type) {
  const {id,kind,start,end,status,needs,notes} = task;
  if (typeof id!=="string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw Error("Invalid task ID.");
  if (!kinds.has(kind) || !statuses.includes(status)) throw Error("Choose a type and status.");
  for (const date of [start,end]) {
    if (typeof date!=="string" || !/^\d{4}-\d\d-\d\d$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || iso(Date.parse(date))!==date || date<from || date>to)
      throw Error("Keep all task dates between "+from+" and "+to+".");
  }
  if (start>end) throw Error("The finish date must be on or after the start.");
  if (singleDay(task) && start!==end) throw Error("Meetings and milestones use one date.");
  if (!Array.isArray(needs) || new Set(needs).size!==needs.length) throw Error("Invalid dependencies.");
  if (typeof notes!=="string" || notes.length>2000) throw Error("Keep notes under 2,001 characters.");
  const comments=task.comments===undefined?[]:task.comments;
  if(!Array.isArray(comments)||comments.some(c=>typeof c?.text!=="string"||!c.text.trim()||
    c.text.length>2000||typeof c.at!=="string"||!Number.isFinite(Date.parse(c.at))))
    throw Error("Invalid task comment.");
  const parentId=task.parentId;
  if(parentId!==undefined && typeof parentId!=="string")throw Error("Invalid parent ID.");
  const resume=task.resumeStatus;
  if(resume!==undefined && (!statuses.includes(resume) || resume==="Done"))throw Error("Invalid previous task status.");
  const sources=type==="role"?clean(task.sources??"","data sources",600,false):"";
  if(type!=="role" && task.sources!==undefined)throw Error("Task data sources require an operation.");
  const fields=scheduleFields(task,type);
  Object.assign(fields,taskPlanningFields(task));
  if(task.sourceLabels!==undefined){
    const labels=connectionLabels(task.sourceLabels);
    if(labels)fields.sourceLabels=labels;
  }
  if(fields.cadence&&hasPrerequisites(task))throw Error("Repeating work can't wait for another project.");
  if(status==="Done"){
    if(task.lastOpen && statuses.includes(task.lastOpen)&&task.lastOpen!=="Done")fields.lastOpen=task.lastOpen;
    if(task.review && !["correct","error"].includes(task.review))throw Error("Choose a review outcome.");
    if(task.review)fields.review=task.review;
    if(task.completedOn){
      if(typeof task.completedOn!=="string"||!dateField(task.completedOn))throw Error("Choose a valid completion date.");
      fields.completedOn=task.completedOn;
    }
  }
  return {id,kind,start,end,status,...fields,...(sources?{sources}:{}),...(resume?{resumeStatus:resume}:{}),needs:[...needs],...prerequisiteFields(task),notes,...(comments.length?{comments:comments.map(({text,at})=>({text,at}))}:{}),...(parentId?{parentId}:{}),
    name:clean(task.name,"work item name",120),group:clean(task.group,"phase",60),
    assignee:clean(task.assignee,"name",120,false),lead:clean(task.lead,"role",80,false)};
}
export function editSection(plan,name,previous) {
  const label=clean(name,"section",60);
  const sections=sectionNames(plan);
  const index=previous===undefined ? sections.length : sections.indexOf(previous);
  if (index<0) throw Error("Unknown section.");
  if (sections.some((n,i)=>i!==index && n.toLowerCase()===label.toLowerCase()))
    throw Error("That section already exists.");
  sections[index]=label;
  const tasks=plan.tasks.map(t=>t.group===previous ? {...t,group:label} : t);
  const library=plan.library&&previous!==undefined?{...plan.library,
    items:plan.library.items.map(doc=>doc.section===previous?{...doc,section:label}:doc)}:plan.library;
  return validatePlan({...plan,tasks,sections,library});
}
function checkHierarchy(result,plan,index) {
  if (plan.sections!==undefined) {
    if(!Array.isArray(plan.sections)) throw Error("Expected a list of sections.");
    result.sections=plan.sections.map(n=>clean(n,"section",60));
    if(new Set(result.sections).size!==result.sections.length) throw Error("Duplicate section.");
    result.sections=sectionNames(result);
  }
  for(const item of result.tasks){
    if(!item.parentId)continue;
    const parent=index.get(item.parentId);
    if(!parent || parent===item || parent.parentId || parent.kind!=="work")
      throw Error("Choose a top-level task as the parent.");
    if(parent.group!==item.group)throw Error("A subtask must be in the same section as its parent.");
  }
}
function subtaskProgress(tasks) {
  const progress=new Map();
  for(const {parentId,status,retired} of tasks){
    if(!parentId||retired)continue;
    const state=status==="Done"?"Done":"Planned";
    const previous=progress.get(parentId);
    progress.set(parentId,previous && previous!==state?"In progress":state);
  }
  return progress;
}

// Only validated work parents have children. Keep their original open status
// through partial and full completion so detaching subtasks is reversible.
function syncParentProgress(tasks) {
  const progress=subtaskProgress(tasks);
  for(const task of tasks){
    const state=progress.get(task.id);
    if(!state && !task.resumeStatus)continue;
    delete task.review;
    delete task.completedOn;
    delete task.lastOpen;
    const open=task.status==="Blocked"?"Blocked":task.resumeStatus??task.status;
    delete task.resumeStatus;
    if(state==="Done"){
      if(open!=="Done")task.resumeStatus=open;
      task.status="Done";
    }else if(state==="In progress" && open!=="Blocked"){
      if(open==="Planned")task.resumeStatus=open;
      task.status="In progress";
    }else if(state && task.status==="Done" && open!=="Blocked"){
      // Reopening the only child also resumes work.
      task.status="In progress";
    }else task.status=open;
  }
}

function parentStatusError(progress,value) {
  if(!progress || progress===value)return "";
  if(progress==="Done")return "Reopen one of the subtasks first.";
  if(value==="Done")return "Finish the remaining subtasks first.";
  if(progress==="In progress" && value==="Planned")return "Some subtasks are already done.";
  return "";
}

function validateLink(item) {
  if(!item || typeof item.id!=="string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id))throw Error("Invalid link ID.");
  const title=clean(item.title,"link title",120);
  const description=clean(item.description??"","link description",400,false);
  const url=clean(item.url,"link URL",4096);
  const authority=/^https?:\/\/([^/?#]+)/i.exec(url)?.[1];
  if(!authority || authority.includes("@") || /[\s\\]/u.test(url))
    throw Error("Use an HTTP or HTTPS link without spaces or embedded credentials.");
  let address;
  try {address=new URL(url)} catch {throw Error("Enter a valid web address.")}
  if(!address.hostname || address.username || address.password)throw Error("Check the link address.");
  return {id:item.id,title,url,description};
}

export function editLink(plan,link,operation="save",position) {
  const links=[...(plan.links??[])];
  const index=links.findIndex(item=>item.id===link.id);
  if(index<0 && (link.id!==undefined || operation!=="save"))throw Error("Unknown project link.");
  if(operation!=="move" && position!==undefined)throw Error("Position is only used to move a link.");
  if(operation==="save"){
    if(index<0)links.push({...link,id:crypto.randomUUID()});
    else links[index]={...links[index],...link};
  }else if(operation==="remove"){
    links.splice(index,1);
  }else if(operation==="move"){
    if(!Number.isInteger(position) || position<0 || position>=links.length)throw Error("Invalid link position.");
    const [item]=links.splice(index,1);
    links.splice(position,0,item);
  }else throw Error("Unknown link operation.");
  return validatePlan({...plan,links});
}

// Offline hints only. Never fetch titles, favicons or previews from linked sites.
export function linkSource(url) {
  const {hostname,pathname}=new URL(url);
  const host=hostname.replace(/\.$/,"");
  const matches=domain=>host===domain || host.endsWith("."+domain);
  if(matches("docs.google.com")){
    if(pathname.startsWith("/spreadsheets/"))return "Google Sheets";
    if(pathname.startsWith("/presentation/"))return "Google Slides";
    return "Google Docs";
  }
  if(matches("drive.google.com"))return "Google Drive";
  if(["outlook.office.com","outlook.office365.com","outlook.live.com","outlook.cloud.microsoft"].some(matches))return "Outlook";
  if(matches("otter.ai"))return "Otter";
  if(matches("1drv.ms") || matches("onedrive.live.com") || host.endsWith("-my.sharepoint.com"))return "OneDrive";
  if(matches("sharepoint.com"))return "SharePoint";
  if(matches("slack.com"))return "Slack";
  if(matches("asana.com"))return "Asana";
  if(matches("github.com"))return "GitHub";
  return "Website";
}

function binaryData(value,maxBytes,label) {
  if(typeof value!=="string" || !value || value.length>4*Math.ceil(maxBytes/3) ||
    value.length%4!==0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error("Invalid "+label+" data.");
  const decoded=atob(value);
  if(!decoded || decoded.length>maxBytes || btoa(decoded)!==value)throw Error("Invalid "+label+" size or encoding.");
  return decoded;
}

export function validateBranding(brand) {
  const name=clean(brand?.name,"workspace name",64);
  const {header,foreground,accent,logo=""}=brand;
  if(![header,foreground,accent].every(c=>typeof c==="string" && /^#[a-f0-9]{6}$/i.test(c)))
    throw Error("Choose six-digit hex colors.");
  if(contrast(header,foreground)<4.5)throw Error("Choose a stronger contrast between header and text.");
  if(logo!==""){
    const prefix="data:image/png;base64,";
    if(typeof logo!=="string" || !logo.startsWith(prefix))throw Error("Use a PNG logo.");
    const raw=binaryData(logo.slice(prefix.length),262144,"logo");
    if(raw.length<45 || !raw.startsWith("\x89PNG\r\n\x1a\n\0\0\0\rIHDR") ||
       !raw.endsWith("IEND\xaeB\x60\x82"))throw Error("Invalid PNG logo.");
    const size=new DataView(Uint8Array.from(raw.slice(16,24),c=>c.charCodeAt(0)).buffer);
    if([0,4].some(i=>!size.getUint32(i)||size.getUint32(i)>4096))throw Error("Invalid logo dimensions.");
  }
  return {name,logo,header,foreground,accent};
}

export function documentLink(input) {
  const {url}=validateLink({id:"document",title:"Link",url:input});
  if(!url.toLowerCase().startsWith("https://"))throw Error("Use an HTTPS document link.");
  return url;
}
export const onlineFileLimit=50*1024*1024;
export const onlinePlanLimit=500*1024*1024;
// A hosted page lists each small file by its digest and loads the contents when someone opens it.
// Everywhere else a listed file is refused, because a saved copy must carry the file itself.
export const libraryFileLimit=1048576;
export const libraryLimit=2097152;
let listedFiles=false;
export function allowListedFiles(){listedFiles=true}
const documentTypes=["pdf","txt","md","csv","png","jpg","jpeg","docx","xlsx","pptx"];
// Older open tabs can save a plan after discarding fields they do not recognize.
export function dropsSavedFields(before,input){
  if(hasTaskPlanning(before)&&input.supportsTaskPlanning!==true)return true;
  if(before.automation&&!input.plan?.automation)return true;
  if(hasTaskSources(before)&&input.supportsTaskSources!==true)return true;
  if(before.connections&&input.supportsConnections!==true&&
      !input.plan?.connections?.connectors&&!input.plan?.connections?.sources)return true;
  return before.library?.taskLinks?.length&&!input.plan?.library?.taskLinks?.length&&input.supportsTaskLinks!==true;
}
// A relationship belongs to this initiative. Files, links and tasks keep their own IDs.
export function withTaskLinks(library,links){
  const next={...library};
  if(links.length)next.taskLinks=links;
  else delete next.taskLinks;
  return next;
}
export function retainTaskLinks(library,tasks){
  if(!library?.taskLinks)return library;
  const ids=new Set(tasks.map(t=>t.id));
  return withTaskLinks(library,library.taskLinks.filter(link=>ids.has(link.taskId)));
}
function validateLibrary(library,sections,listed,tasks) {
  if(!Array.isArray(library?.items)||!Array.isArray(library.folders))throw Error("Invalid document library.");
  const folders=library.folders.map(name=>clean(name,"folder",60));
  if(new Set(folders.map(f=>f.toLowerCase())).size!==folders.length)throw Error("Duplicate folder name.");
  const ids=new Set();
  let bytes=0,stored=0;
  const items=library.items.map(item=>{
    const {id,folder=""}=item;
    if(typeof id!=="string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)||ids.has(id))throw Error("Invalid document ID.");
    ids.add(id);
    if(folder!==""&&!folders.includes(folder))throw Error("Choose an existing folder.");
    if(item.section!==undefined&&(folder||!sections.includes(item.section)))throw Error("Choose one existing section or folder.");
    const placement=item.section?{section:item.section,folder:""}:{folder};
    const title=clean(item.title,"document title",120);
    const type=item.type===undefined||item.type===""?{}:{type:clean(item.type,"document type",36)};
    if(item.url!==undefined){
      if(item.filename!==undefined||item.data!==undefined||item.storedBytes!==undefined)throw Error("Choose a file or link.");
      return {id,title,...placement,...type,url:documentLink(item.url)};
    }
    const filename=clean(item.filename,"filename",180);
    if(/[\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/u.test(filename)||filename.startsWith(".")||
       !filename.includes(".")||!documentTypes.includes(filename.split(".").pop().toLowerCase()))
      throw Error("Use a PDF, text, Markdown, CSV, PNG, JPEG or modern Office document.");
    if(item.storedBytes!==undefined){
      const {digest,storedBytes}=item;
      if(item.data!==undefined||typeof digest!=="string"||!/^[0-9a-f]{64}$/.test(digest)||
        !Number.isSafeInteger(storedBytes)||storedBytes<=0||storedBytes>onlineFileLimit)
        throw Error("Invalid online document.");
      stored+=storedBytes;
      return {id,title,...placement,...type,filename,storedBytes,digest};
    }
    if(listed&&item.data===undefined&&typeof item.digest==="string"&&/^[0-9a-f]{64}$/.test(item.digest))
      return {id,title,...placement,...type,filename,digest:item.digest};
    bytes+=binaryData(item.data,libraryFileLimit,"document").length;
    if(bytes>libraryLimit)throw Error("The Library holds up to 2 MiB of files. Link larger documents instead.");
    return {id,title,...placement,...type,filename,data:item.data};
  });
  if(bytes+stored>onlinePlanLimit)throw Error("The online Library holds up to 500 MiB of files.");
  if(library.taskLinks===undefined)return {folders,items};
  if(!Array.isArray(library.taskLinks))throw Error("Invalid task document links.");
  const seen=new Set();
  const links=library.taskLinks.map(link=>{
    const {taskId,documentId}=link??{};
    if(!tasks.has(taskId)||!ids.has(documentId))throw Error("Choose a task and document in this initiative.");
    const key=taskId+":"+documentId;
    if(seen.has(key))throw Error("This document is already linked to the task.");
    seen.add(key);
    if(link.source!==undefined&&typeof link.source!=="boolean")throw Error("Invalid Library source.");
    return link.source?{taskId,documentId,source:true}:{taskId,documentId};
  });
  return withTaskLinks({folders,items},links);
}

// Portable access profiles are planning data. A connected host uses only
// signed-in membership and its own policy, never a downloaded profile.
function accessProfile(input){
  const {role,tabs}=input??{};
  if(!["owner","contributor","viewer"].includes(role)||!tabs||typeof tabs!=="object"||Array.isArray(tabs))
    throw Error("Invalid project access.");
  const entries=Object.entries(tabs);
  for(const [key,level] of entries){
    if(!/^(overview|team|gantt|tasks|board|calendar|library|deliverables|analytics|prospects|sequences|pipeline|custom-[\w-]{1,80})$/.test(key)||
       !["hidden","view","edit"].includes(level)||
       (role==="viewer"||role!=="owner"&&["board","calendar"].includes(key))&&level==="edit"||role==="owner"&&level!=="edit")
      throw Error("Invalid tab permission.");
  }
  return {role,tabs:Object.fromEntries(entries)};
}
export function validatePlan(plan,listed=listedFiles) {
  const result = emptyPlan(plan.name,plan.month,plan.type);
  if(plan.automation!==undefined)result.automation=validFlowData(result.type,plan.automation);
  if(plan.domain!==undefined){
    const domain=clean(plan.domain,"domain",80,false);
    if(domain)result.domain=domain;
  }
  // Private setup labels only. No account identifiers, tokens or connection state.
  if(plan.connections!==undefined){
    const labels=connectionLabels(plan.connections);
    if(labels)result.connections=labels;
  }
  if(plan.capabilities!==undefined){
    result.capabilities=checkedCapabilities(result.type,plan.capabilities);
    for(const key of ["deliverables","prospects","sequences"]){
      if(enabled(result,key)||plan[key]!==undefined)result[key]=[];
      else delete result[key];
    }
  }
  for(const key of ["objective","target"]) result[key]=clean(plan[key]??"",key,600,false);
  result.strategy=result.type==="role"?recordText(plan.strategy??"","job description"):clean(plan.strategy??"","strategy",600,false);
  if(plan.endDate!==undefined&&result.type!=="role")result.endDate=plan.endDate;
  if(plan.team!==undefined&&!Array.isArray(plan.team)) throw Error("Invalid team.");
  const names=new Set();
  for(const input of plan.team??[]){
    const name=clean(input.name,"member name",100);
    if(name.includes(",")||names.has(name.toLowerCase())) throw Error("Use unique names without commas.");
    names.add(name.toLowerCase());
    if(!["human","agent"].includes(input.type)) throw Error("Invalid member type.");
    const member={name,type:input.type,role:clean(input.role??"","role",120,false)};
    const teamGroup=clean(input.teamGroup??"","team group",80,false);
    if(teamGroup)member.teamGroup=teamGroup;
    if(input.responsibilities!==undefined){
      const description=recordText(input.responsibilities,"responsibilities");
      if(description.length>600)throw Error("Use at most 600 characters for responsibilities.");
      if(description)member.responsibilities=description;
    }
    if(input.access!==undefined){
      if(input.type!=="human")throw Error("Only people can have project access.");
      member.access=accessProfile(input.access);
    }
    if(input.type==="agent"){
      for(const key of ["skills","connectors","context","permissions","supervisor"])
        member[key]=clean(input[key]??"",key,600,false);
    }
    result.team.push(member);
  }
  for(const m of result.team) if(m.supervisor&&!result.team.some(h=>h.type==="human"&&h.name===m.supervisor))
    throw Error("Choose a human supervisor on this team.");
  const [from,to] = workBounds(result);
  if (!Array.isArray(plan.tasks)) throw Error("Expected a list of tasks.");
  result.tasks = plan.tasks.map(t=>validateTask(t,from,to,result.type));
  const index = new Map(result.tasks.map(t=>[t.id,t]));
  if (index.size!==result.tasks.length) throw Error("Duplicate task ID.");
  checkHierarchy(result,plan,index);
  checkRetirements(index);
  syncParentProgress(result.tasks);
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visited.has(id)) return;
    if (!index.has(id)) throw Error("This dependency is missing.");
    if (visiting.has(id)) throw Error("These dependencies create a cycle.");
    visiting.add(id);
    index.get(id).needs.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }
  result.tasks.forEach(t=>visit(t.id));
  validateRecords(result,plan);
  if(plan.library!==undefined)result.library=validateLibrary(plan.library,sectionNames(result),listed,index);
  if(plan.branding!==undefined)result.branding=validateBranding(plan.branding);
  if(plan.links!==undefined){
    if(!Array.isArray(plan.links))throw Error("Expected a list of project links.");
    const links=plan.links.map(validateLink);
    if(new Set(links.map(item=>item.id)).size!==links.length)throw Error("Duplicate link ID.");
    if(links.length)result.links=links;
  }
  if(plan.tabs!==undefined)result.tabs=validateTabs(result,plan.tabs);
  else delete result.tabs; // Keep older saved layouts unchanged.
  return result;
}
export function updateTask(plan, item) {
  const tasks = plan.tasks.slice();
  const index = tasks.findIndex(t=>t.id===item.id);
  if(tasks[index]?.retired)throw Error("Restore this task before editing it.");
  if(index>=0 && item.status!==tasks[index].status){
    const reason=parentStatusError(subtaskProgress(tasks).get(item.id),item.status);
    if(reason)throw Error(reason);
  }
  if(index>=0&&plan.type==="role"&&tasks[index].status!=="Done"&&item.status==="Done")item={...item,lastOpen:tasks[index].status};
  const moved=index>=0 && tasks[index].group!==item.group;
  if(moved) for(const [i,t] of tasks.entries())
    if(t.parentId===item.id) tasks[i]={...t,group:item.group};
  tasks[index<0 ? tasks.length : index] = item;
  const sections=moved || item.parentId ? sectionNames(plan) : plan.sections;
  return validatePlan({...plan,tasks,sections});
}
export function removeTask(plan,id){
  if(plan.tasks.some(t=>t.retired&&(t.id===id||t.retired.replacementId===id||t.needs.includes(id)||t.parentId===id)))
    throw Error("Restore the retired task before deleting it or its linked work.");
  if(!plan.tasks.some(t=>t.id===id))throw Error("Unknown task.");
  // Keep children as independent tasks and remove only the deleted dependency.
  const tasks=plan.tasks.filter(t=>t.id!==id).map(t=>{
    const next={...t,needs:t.needs.filter(key=>key!==id)};
    if(next.parentId===id)delete next.parentId;
    return next;
  });
  return validatePlan({...plan,sections:sectionNames(plan),tasks,library:retainTaskLinks(plan.library,tasks)});
}
export function shiftDates(plan,task,mode,delta) {
  const [first,last]=workBounds(plan).map(Date.parse);
  const days=(last-first)/DAY+1;
  const dateAt=i=>iso(first+i*DAY);
  const offset=d=>(Date.parse(d)-first)/DAY;
  const a = offset(task.start), b = offset(task.end);
  const clamp = (value,low,high)=>Math.max(low,Math.min(high,value));
  if (!singleDay(task)) {
    if (mode === "start") return [dateAt(clamp(a+delta,0,b)),task.end];
    if (mode === "end") return [task.start,dateAt(clamp(b+delta,a,days-1))];
  }
  const shift = clamp(delta,-a,days-1-b);
  return [dateAt(a+shift),dateAt(b+shift)];
}
// Snapshot data lives in an inert script element. Escape every tag opener.
// Older writers discard fields they do not know, so they must refuse the file instead.
// Version 2 marks a chosen finish date. Version 3 marks prerequisites in other projects,
// with or without a finish. Version 4 protects task documents, including plans with prerequisites.
// Version 5 protects initiative connection labels, with or without task documents.
// Version 6 protects local Operation workflows and run evidence.
// Version 7 is reserved for the company demo's meeting times. Version 8 protects task sources.
function hasTaskSources(plan){
  return plan.tasks.some(t=>t.sourceLabels)||!!plan.library?.taskLinks?.some(link=>link.source);
}
// Format 10 protects task priority and retirement from older editors.
export function hasTaskPlanning(plan){
  return plan.tasks?.some(t=>t.priority||t.retired||t.retirementHistory)??false;
}
export const planVersions=[1,2,3,4,5,6,8,10];
export function encodePlan(plan,edition,listed=false) {
  const valid=validatePlan(plan,listed);
  const version=hasTaskPlanning(valid)?10:hasTaskSources(valid)?8:valid.automation?6:valid.connections?5:valid.library?.taskLinks?4:planHasPrerequisites(valid)?3:valid.endDate===undefined?1:2;
  return JSON.stringify({version,edition,plan:valid}).replace(/</g,"\\u003c");
}
export function decodePlan(raw,expected) {
  const {version,edition,plan}=JSON.parse(raw);
  if (!planVersions.includes(version) || typeof edition!=="string" || !/^[a-z0-9-]{1,80}$/.test(edition)
      || (expected && edition!==expected)) throw Error("Unrecognized project file.");
  if (version===2 && plan?.endDate===undefined) throw Error("This plan is missing its saved finish date.");
  const valid=validatePlan(plan);
  if((version===10)!==hasTaskPlanning(valid))throw Error("Task planning data does not match the file version.");
  if(version<10&&(version===8)!==hasTaskSources(valid))throw Error("Task sources do not match the file version.");
  if(version<8&&(version===6)!==!!valid.automation)throw Error("Workflow data does not match the file version.");
  if (version<6&&(version===5)!==!!valid.connections) throw Error("Initiative connections do not match the file version.");
  if (version<5&&(version===4)!==!!valid.library?.taskLinks) throw Error("The task document links do not match the file version.");
  if (version===3 && !planHasPrerequisites(valid)) throw Error("This plan is missing its saved prerequisites.");
  return {edition,plan:valid};
}
export function planStore(storage,path,edition) {
  const key="rudi-projects:v1:"+edition+":"+path;
  // Never overwrite a different tab's newer edits with an older snapshot.
  let lastRead;
  return {
    // Monitoring another tab must not advance the editor's conflict guard.
    peek(){
      const raw=storage().getItem(key);
      if(raw===null&&lastRead!=null)throw Error("Missing saved copy.");
      return raw===null?null:decodePlan(raw,edition).plan;
    },
    load(){
      const raw=storage().getItem(key);
      const restored=raw===null ? null : decodePlan(raw,edition).plan;
      lastRead=raw;
      return restored;
    },
    save(plan){
      try {
        const target=storage();
        if (target.getItem(key)!==lastRead) return false;
        const data=encodePlan(plan,edition);
        target.setItem(key,data);
        lastRead=data;
        return true;
      } catch {
        return false;
      }
    }
  };
}

export function putMember(plan,member,previous=""){
  if(previous&&!plan.team.some(m=>m.name===previous))throw Error("Unknown member.");
  const rename=name=>previous&&name===previous?member.name.trim():name;
  const team=plan.team.map(m=>m.name===previous?member:{...m,supervisor:rename(m.supervisor)});
  if(!previous)team.push(member);
  // Only a confirmed owner can fill the untouched setup profile. Do not
  // guess from member order or change an existing supervisor.
  const owners=team.filter(m=>m.type==="human"&&m.access?.role==="owner");
  if(owners.length===1&&member===owners[0]){
    const managers=team.filter(hasManagerSkill);
    const [pending]=managers;
    if(managers.length===1 && defaultManager(pending,plan.type) && !pending.supervisor &&
        pending.role===managerRole(pending.name,false)){
      pending.supervisor=member.name.trim();
      pending.role=managerRole(pending.name,true);
    }
  }
  if(defaultManager(member,plan.type)){
    team[team.indexOf(member)]={...member,role:managerRole(member.name,member.supervisor)};
  }
  const tasks=previous?plan.tasks.map(t=>({...t,assignee:t.assignee.split(",").map(x=>rename(x.trim())).join(", ")})):plan.tasks;
  const next={...plan,team,tasks};
  for(const key of ["prospects","deliverables"]){
    if(plan[key])next[key]=plan[key].map(r=>({...r,owner:rename(r.owner)}));
  }
  return validatePlan(next);
}

export const stages=["Qualified","Contacted","Connected","Replied","Demo booked","Demo held","Proposal","Won","Lost","Do not contact"];
export const deliveryStates=["Planned","In progress","In review","Accepted","Blocked"];
export const recordFields={
  prospect:["name","company","role","opening","tools","wave","priority","profile","jobUrl","email","notes","stage","nextAction","followUp","owner"],
  sequence:["name","prospectId","connection","followup","subject","email","notes"],
  deliverable:["name","owner","due","status","criteria","link","notes"]
};
function recordText(value,key){
  if(typeof value!=="string"||value.length>5000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))throw Error("Invalid "+key+" (maximum 5000 characters).");
  return value.trim();
}
function dateField(s){
  return !s||(/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&iso(Date.parse(s))===s);
}
function validateRecord(type,item,plan){
  const {id}=item;
  if(typeof id!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw Error("Invalid record ID.");
  const row={id};
  for(const k of recordFields[type])row[k]=recordText(item[k]??"",k);
  row.name=clean(row.name,"name",180);
  if(row.owner&&!plan.team.some(m=>m.name===row.owner))throw Error("Unknown owner. Choose a team member.");
  for(const url of [row.profile,row.jobUrl,row.link]){
    if(url&&!/^https?:\/\//i.test(url))throw Error("Use an HTTP or HTTPS link.");
    if(url)new URL(url);
  }
  if(type==="prospect"){
    row.company=clean(row.company,"company",180);
    row.stage ||= stages[0];
    if(!stages.includes(row.stage)||!dateField(row.followUp))throw Error("Invalid stage or follow-up date.");
    if(row.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email))throw Error("Invalid email.");
    if(row.priority&&!/^(?:100(?:\.0+)?|\d{1,2}(?:\.\d+)?)$/.test(row.priority))throw Error("Priority must be 0 to 100.");
    row.history=(item.history??[]).map(({from,to,at})=>{
      if(!stages.includes(from)||!stages.includes(to)||typeof at!=="string"||!Number.isFinite(Date.parse(at)))throw Error("Invalid stage history.");
      return {from,to,at};
    });
    if(row.history.length&&row.history.at(-1).to!==row.stage)throw Error("Inconsistent stage history.");
  }
  if(type==="sequence"){
    if(row.prospectId&&!plan.prospects?.some(p=>p.id===row.prospectId))throw Error("Unknown prospect.");
    if(!row.connection&&!row.followup&&!row.email)throw Error("Enter at least one message.");
  }
  if(type==="deliverable"){
    Object.assign(row,scheduleFields(item,plan.type));
    row.status ||= deliveryStates[0];
    if(!deliveryStates.includes(row.status)||!dateField(row.due))throw Error("Invalid status or due date.");
  }
  return row;
}
function validateRecords(plan,input){
  for(const type of Object.keys(recordFields)){
    const key=type+"s";
    if(!(key in plan)){
      if(input[key]!==undefined)throw Error("Wrong plan type for "+key);
      continue;
    }
    const items=input[key]??[];
    if(!Array.isArray(items))throw Error("Invalid "+key);
    plan[key]=items.map(row=>validateRecord(type,row,plan));
    if(new Set(plan[key].map(row=>row.id)).size!==items.length)throw Error("Duplicate record ID.");
  }
}
export function editRecord(plan,type,input){
  const key=type+"s",list=plan[key];
  if(!Object.hasOwn(recordFields,type)||!enabled(plan,key)||!Array.isArray(list))throw Error("Wrong plan type for "+key);
  const old=list.find(row=>row.id===input.id);
  if(input.id!==undefined&&!old)throw Error("Unknown record ID.");
  const item={id:crypto.randomUUID(),...old,...input};
  if(old&&type==="prospect"&&item.stage!==old.stage){
    item.history=[...old.history,{from:old.stage,to:item.stage,at:new Date().toISOString()}];
  }
  return validatePlan({...plan,[key]:old?list.map(r=>r===old?item:r):[...list,item]});
}
function counts(items,key,labels){
  return Object.fromEntries(Array.from(labels,label=>[label,items.filter(x=>x[key]===label).length]));
}
export function analytics(plan){
  const work=activeTasks(plan.tasks);
  const tasks=counts(work,"status",statuses);
  const quality=reviewStats(work);
  const result={tasks,quality};
  if(enabled(plan,"deliverables")){
    result.total=plan.deliverables.length;
    result.states=counts(plan.deliverables,"status",deliveryStates);
  }
  if(!enabled(plan,"outreach"))return result;
  const people=plan.prospects;
  return {...result,prospects:people.length,companies:new Set(people.map(x=>x.company.toLowerCase())).size,
    sequences:plan.sequences.length,withDrafts:new Set(plan.sequences.map(s=>s.prospectId).filter(Boolean)).size,
    stages:counts(people,"stage",stages),waves:counts(people,"wave",new Set(people.map(x=>x.wave)))};
}

// Core views are never part of the editable layout. Older plans omit tabs.
export function defaultTabs(type){
  if(type!=="project")return builtInTabs({type});
  return [{id:"library",visible:true},{id:"custom-decisions",name:"Decisions",visible:true,items:[]},
    {id:"deliverables",visible:true},{id:"analytics",visible:true}];
}
const toolTabs=["deliverables","prospects","sequences","pipeline"];
export function builtInTabs(plan){
  const ids=toolTabs.filter(id=>enabled(plan,id));
  return [...ids,"analytics","library"].map(id=>({id,visible:true}));
}
function validateTabs(plan,tabs){
  if(!Array.isArray(tabs))throw Error("Invalid tab layout.");
  const required=new Set(builtInTabs(plan).map(tab=>tab.id));
  const ids=new Set();
  const names=new Set(["overview","team","gantt","tasks",...required]);
  if(!tabs.some(t=>t?.id==="library"))names.delete("library");
  const result=tabs.map(tab=>{
    if(typeof tab?.visible!=="boolean"||typeof tab.id!=="string")throw Error("Invalid tab.");
    const {id,visible}=tab;
    if(ids.has(id))throw Error("Duplicate tab ID.");
    ids.add(id);
    if(required.delete(id)||plan.capabilities&&toolTabs.includes(id))return {id,visible};
    if(!/^custom-[a-z0-9-]{1,64}$/.test(id)||!Array.isArray(tab.items))throw Error("Invalid tab.");
    const name=clean(tab.name,"tab name",32);
    if(names.has(name.toLowerCase()))throw Error("Choose a unique tab name.");
    names.add(name.toLowerCase());
    const items=tab.items.map(item=>{
      if(typeof item?.done!=="boolean")throw Error("Invalid tab item.");
      if(item.date&&!dateField(item.date))throw Error("Invalid item date.");
      return {name:clean(item.name,"item title",120),notes:recordText(item.notes,"notes"),done:item.done,...(item.date?{date:item.date}:{})};
    });
    return {id,name,visible,items};
  });
  required.delete("library"); // Layouts created before the library was available.
  if(required.size)throw Error("Missing built-in tab.");
  return result;
}
