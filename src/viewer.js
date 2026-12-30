// This adapter receives only the approved snapshot. There is no draft plan or write transport.
const review=JSON.parse(get("schedule-data").textContent);
const workspace=review.workspace??{};
const viewKeys=()=>workLayoutsEnabled?reviewedViews(review):navigation(review.tabs);

function reviewedLibrary(){
  const items=[...(workspace.documents??[])];
  if(viewKeys().includes("library")&&workspace.textDownloads!==false){
    const download=(title,filename,lines)=>{
      const bytes=new TextEncoder().encode(lines.join("\n"));
      let data="";
      for(const byte of bytes)data+=String.fromCharCode(byte);
      items.push({title,filename,data:btoa(data)});
    };
    const title=review.title+" · "+review.period;
    if(review.objective)download("Project brief","project-brief.txt",
      [title,review.objective,workspace.strategy,workspace.target,
        ...(workspace.sections??[]).flatMap(s=>[s.title,s.body]),...review.meetings.map(d=>[d,workspace.reviews?.[d]].filter(Boolean).join(" · ")),review.caveat]);
    if(review.rows.length)download("Activity schedule","activity-schedule.txt",[title,"",...review.rows.map(r=>
      [review.groups[r.group],r.title,r.team,r.start,r.end,r.status].join(" · ")),review.caveat]);
  }
  const grouped=items.map(item=>({...item,folder:item.url?"Project guides":"Text downloads"}));
  return {folders:[...new Set(grouped.map(item=>item.folder))],items:grouped};
}
function reviewedPlan(){
  const members=workspace.team?.length?workspace.team:
    [...new Set(review.rows.map(row=>row.team))].map(name=>({
      name,role:[...new Set(review.rows.filter(row=>row.team===name).map(row=>review.groups[row.group]))].join(", ")
    }));
  return {name:review.title,month:review.first.slice(0,7),endDate:review.last,type:"project",objective:review.objective,
    strategy:workspace.strategy,target:workspace.target,
    briefSections:workspace.sections,reviews:review.meetings.map(date=>({date,name:workspace.reviews?.[date]})),caveat:review.caveat,branding:workspace.branding,
    team:members.map(person=>({...person,type:workspace.team?.length?"human":"team"})),
    tasks:review.rows.map(row=>({id:row.id,group:review.groups[row.group],name:row.title,teamLabel:row.team,
      kind:row.kind,status:row.status,start:row.start,end:row.end,needs:row.needs,assignee:""})),
    library:reviewedLibrary(),next:review.next};
}

// Only reviewed schedule rows contribute to progress and attention items.
function overviewReport(){
  const counts=Object.fromEntries(statuses.map(status=>[status,0]));
  for(const task of tasks)counts[task.status]++;
  return {counts,total:tasks.length,tasks};
}

function attentionItems(work){
  // Honor a reviewed replacement (including null) without inferring why a task was skipped.
  const next=plan.next===undefined?nextOpenTask(work)?.id:plan.next;
  const items=[];
  for(const task of work){
    let label;
    if(task.status==="Blocked")label="Blocked";
    else if(task.status==="In progress")label="Active";
    else if(task.id===next)label=task.kind==="decision"?"Decision":"Ready";
    if(label)items.push({label,name:task.name,owner:task.teamLabel,date:task.end,open:()=>showTask(task)});
  }
  return items;
}

function showTask(t){
  showPanel(t.group,t.name,rangeLabel(t),palette[Math.max(0,review.groups.indexOf(t.group))%palette.length][0],t.id);
  const editable=workLayoutsEnabled&&review.editRevision&&["list","gantt"].includes(section)&&review.rows.some(row=>row.id===t.id);
  reviewTask(t,editable?editReviewedTask(t):undefined);
  const summary=add(content,"dl","taskSummary");
  for(const [label,value] of [["Team",t.teamLabel],["Status",t.status]]){
    if(!value)continue;
    add(summary,"dt","",label);
    add(summary,"dd","",value);
  }
  for(const [title,related] of [
    ["Depends on",tasks.filter(item=>t.needs.includes(item.id))],
    ["Needed by",tasks.filter(item=>item.needs.includes(t.id))]
  ]){
    if(!related.length)continue;
    add(content,"h3","",title);
    for(const item of related)action(content,item.name+" · "+rangeLabel(item),()=>{if(leaveTask(true))showTask(item)},"workLink");
  }
}
if(!viewKeys().length){
  document.body.replaceChildren("Access unavailable.");
}else{
  Object.assign(scheduleOwners,{filter:"team",all:"All teams",values:t=>[t.teamLabel],display:t=>t.teamLabel});
  document.querySelector(".axislead span").textContent="Team";
  get("chart").classList.add("reviewed");
  plan=reviewedPlan();
  if(workLayoutsEnabled)setupViewerLayouts();
  section=workLayoutsEnabled&&review.openFirst?viewerKey(review.openFirst):viewKeys()[0];
  get("storageNote").textContent=(review.role==="contributor"?(review.editRevision?"Contributor":"Contributor preview · Read only"):"View only")+" · "+review.client+" · Updated "+review.updated;
  render();
  if(document.body.dataset.libraryPortal&&location.hash.startsWith("#task-")){
    const task=tasks.find(t=>"#task-"+encodeURIComponent(t.id)===location.hash);
    if(task&&isScheduleTab(section)){
      if(phaseRows.has(task.group))foldSection(task.group,false);
      if(task.parentId)openBranches().add(task.parentId);
      syncFolds();
      rows.get(task.id)?.row.scrollIntoView({block:"center",inline:"nearest"});
      showTask(task);
    }
  }
  const details=get("details");
  if(details)details.onclick=()=>{
    const open=details.getAttribute("aria-expanded")!=="true";
    details.setAttribute("aria-expanded",String(open));
    if(open){
      const intro=add(get("overview"),"div","reviewText",plan.objective);
      intro.id="objective";
      drawScheduleSummary(get("overview"));
    }else get("overview").replaceChildren();
    get("overview").hidden=!open;
    get("schedule").hidden=open;
  };
}
