// The local Worker serves the same revisioned plans and listed files over loopback HTTP.
const loopbackWorkspace=location.protocol==="http:"&&["localhost","127.0.0.1"].includes(location.hostname);
const onlinePlan=document.body.dataset.projectHost==="cloudflare"&&(location.protocol==="https:"||loopbackWorkspace)&&/^\/workspace\/plans\/w-[a-f0-9]{64}$/.test(location.pathname);
const permissionPreview=document.body.dataset.preview;
const guestPlan=document.body.dataset.projectHost==="cloudflare"&&location.protocol==="https:"&&/^\/shared\/plans\/w-[a-f0-9]{64}$/.test(location.pathname);
const delegatedPortal=document.body.dataset.clientPortal==="true"&&document.body.dataset.projectRole==="manager"&&location.protocol==="https:";
const cloudflareProject=delegatedPortal||onlinePlan||guestPlan||!!permissionPreview||document.body.dataset.projectHost==="cloudflare"&&location.protocol==="https:"&&/^\/projects\/[a-z0-9-]+$/.test(location.pathname);
const shared=cloudflareProject||location.protocol==="http:"&&location.hostname==="127.0.0.1"&&location.pathname.startsWith("/plan/");
if(cloudflareProject)allowListedFiles();
let revision,failed=false,pending=Promise.resolve();
let saveProblem;
const nearLimit="Near the 1.8 MB plan limit. Reduce text or move records before adding more.";
function showSaveProblem(){
  storageMessage(saveProblem.message,true);
  if(saveProblem.retry)action(get("storageNote"),"Retry save",()=>{
    if(!saveProblem?.retry)return;
    saveProblem=null;
    saveShared(plan);
  }).id="retrySave";
}
function rejectSave(status,reason,reference){
  const rescue=previewSession?"Keep this tab open and copy your edits.":"Save a copy before reloading.";
  let message,retry=false;
  if(status===413){
    message=reason==="metadata"?"Plan exceeds 1.8 MB. Shorten text or remove records to save again.":
      "Save too large. Reduce the plan or attachments to save again.";
  }else if(status===400||status===422){
    message="Invalid changes. Correct the last edit to save again.";
  }else if(status===409||status===412){
    failed=true;
    message=reason==="reviewTeam"?"Matching profile found. Reuse the profile from Workspace Team.":
      "The shared plan changed. Reload and compare your edits.";
  }else if([401,403,404,410].includes(status)){
    failed=true;
    message=status===401?"Sign-in expired. Sign in again before reopening.":"Editing access is unavailable. Check with the owner.";
  }else{
    retry=true;
    message="Save unconfirmed. Check your connection and retry.";
  }
  const ref=/^[0-9a-f]{32}$/.test(reference)?" Reference "+reference+".":"";
  saveProblem={message:message+" "+rescue+ref,retry};
  showSaveProblem();
  notice("Unsaved changes · "+message);
}
async function postSnapshot(snapshot){
  // A rejected or ambiguous write never advances the local revision. A manual
  // retry sends only the latest draft with the original compare-and-swap guard.
  if(failed||saveProblem?.retry)return;
  saveProblem=null;
  let response;
  try{
    response=await fetch(location.pathname,{...sameOriginPost,signal:AbortSignal.timeout(60000),
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({revision,plan:snapshot,supportsTaskLinks:true,supportsConnections:true,supportsTaskSources:true,supportsTaskPlanning:true})});
    const saved=await response.json().catch(()=>null);
    if(!response.ok)return rejectSave(response.status,saved?.reason,response.headers.get("X-Workspace-Reference"));
    if(typeof saved?.revision!=="string"||!saved.revision)return rejectSave();
    revision=saved.revision;
  }catch{return rejectSave()}
  if(snapshot===plan){
    unsaved=false;
    if(response.headers.get("X-Workspace-Size")==="near-limit")storageMessage("Saved. "+nearLimit,true);
    else storageMessage(cloudflareProject?"Private project · Saved to Cloudflare":"Shared plan saved · Refresh to see AI teammate edits.");
    notice("Saved to workspace",true);
  }
  refreshPrerequisites();
}
function saveShared(snapshot){
  unsaved=true;
  if(failed||saveProblem?.retry)return showSaveProblem();
  storageMessage("Saving shared plan…");
  pending=pending.then(()=>postSnapshot(snapshot));
}
if(openPlan()){
  restoreLayouts();
  const linkedTask=(shared||gallery)&&location.hash.startsWith("#task-")&&
    showsSchedule()&&plan.tasks.find(t=>encodeURIComponent(t.id)===location.hash.slice(6));
  if(linkedTask&&plan.type==="role")chosenWeek=monday(linkedTask.start);
  if(shared&&location.hash==="#gantt")section="gantt";
  const memberLink=cloudflareProject&&/^#team\/(\d+)\/([^/]+)$/.exec(location.hash);
  if(cloudflareProject&&(location.hash==="#team"||memberLink))section="team";
  render();
  watchPrerequisites();
  if(publicStarter&&pristinePlan()){
    const kind=new URLSearchParams(location.search).get("new");
    if(planTypes.includes(kind))showProject(kind);
  }
  if(cloudflareProject&&location.hash==="#branding"&&document.body.dataset.projectRole==="owner")workspaceSettings();
  if(isManager()&&location.hash==="#settings")queueMicrotask(projectAccessSettings);
  if(memberLink&&section==="team"){
    const person=plan.team[Number(memberLink[1])];
    if(person&&encodeURIComponent(revision)===memberLink[2])openTeamMember(person.name);
    else notice("The team has changed. Choose a profile from the current list.");
  }
  if(linkedTask){
    if(phaseRows.has(linkedTask.group))foldSection(linkedTask.group,false);
    if(linkedTask.parentId)openBranches().add(linkedTask.parentId);
    syncFolds();
    rows.get(linkedTask.id)?.row.scrollIntoView({block:"center",inline:"nearest"});
    showTask(linkedTask);
  }else if(cloudflareProject&&location.hash.startsWith("#task-")&&location.hash!=="#task-manager"){
    notice("This task is no longer available. Check the schedule or your access.");
  }
  else if(cloudflareProject&&location.origin===workspaceHost&&location.hash==="#gantt"&&section==="gantt")setExpansion(false);
  if((location.hash==="#task-manager"||document.body.dataset.managerBaseline)&&!pristinePlan())openManager();
}
