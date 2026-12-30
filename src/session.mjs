// The local Worker serves the same revisioned plans and listed files over loopback HTTP.
const loopbackWorkspace=location.protocol==="http:"&&["localhost","127.0.0.1"].includes(location.hostname);
const onlinePlan=document.body.dataset.projectHost==="cloudflare"&&(location.protocol==="https:"||loopbackWorkspace)&&/^\/workspace\/plans\/w-[a-f0-9]{64}$/.test(location.pathname);
const permissionPreview=document.body.dataset.preview;
const guestPlan=document.body.dataset.projectHost==="cloudflare"&&location.protocol==="https:"&&/^\/shared\/plans\/w-[a-f0-9]{64}$/.test(location.pathname);
const cloudflareProject=onlinePlan||guestPlan||!!permissionPreview||document.body.dataset.projectHost==="cloudflare"&&location.protocol==="https:"&&/^\/projects\/[a-z0-9-]+$/.test(location.pathname);
const shared=cloudflareProject||location.protocol==="http:"&&location.hostname==="127.0.0.1"&&location.pathname.startsWith("/plan/");
if(cloudflareProject)allowListedFiles();
let revision,failed=false,pending=Promise.resolve();
function saveShared(snapshot){
  unsaved=true;
  storageMessage("Saving shared plan…");
  pending=pending.then(async()=>{
    if(failed)return;
    const res=await fetch(location.pathname,{...sameOriginPost,headers:{"Content-Type":"application/json"},body:JSON.stringify({revision,plan:snapshot,supportsTaskLinks:true,supportsConnections:true,supportsTaskSources:true})});
    if(res.status===409&&(await res.json().catch(()=>null))?.reason==="reviewTeam"){
      failed=true;
      storageMessage("Matching profile found. Save a copy, then reuse the profile from Workspace Team.",true);
      notice("Review this member in Workspace Team before saving.");
      return;
    }
    if(!res.ok)throw Error("Not saved");
    const saved=await res.json();
    if(typeof saved.revision!=="string"||!saved.revision)throw Error("Missing revision");
    revision=saved.revision;
    refreshPrerequisites();
    if(snapshot===plan){unsaved=false;storageMessage(cloudflareProject?"Private project · Saved to Cloudflare":"Shared plan saved · Refresh to see AI teammate edits.");notice("Saved to workspace",true)}
  }).catch(()=>{
    failed=true;
    storageMessage("Shared plan changed or disconnected. Save a copy before reloading.",true);
    notice("Changes are local only. Save a copy.");
  });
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
