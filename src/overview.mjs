const overviewType=()=>initiativeTitle(plan.type??"project");

// Both adapters supply only the tasks and actions available in their own view.
function drawProjectOverview(root){
  const opened=root.querySelector(".detailToggle[aria-expanded=true]")?.getAttribute("aria-controls");
  root.replaceChildren();
  const page=add(root,"div","projectOverview");
  page.classList.toggle("namesYears",repeatsMonths());
  const keys=viewKeys();
  const schedule=showsSchedule();
  const report=schedule?overviewReport():null;
  const head=add(page,"div","viewHeading");
  const heading=add(head,"h2");
  if(report?.total)projectProgress(page,heading,report);
  else {heading.textContent=overviewType()+" overview";heading.className="tabTitle"}
  if(keys.includes("team")&&(editing||plan.team.length))projectTeam(head,schedule);
  if(editing&&plan.type==="role")workflowOverview(page);
  const outputs=editing&&keys.includes("deliverables")?scopedPlan.deliverables??[]:[];
  if(schedule||outputs.length)projectAttention(page,report?.tasks??[],outputs,schedule);
  if(editing&&plan.type!=="project"&&enabled(plan,"outreach"))campaignFollowUps(page);
  if(report?.total||schedule&&(sectionNames(plan).length||plan.type==="role")){
    const grid=add(page,"div","overviewGrid");
    projectStreams(grid);
    projectDates(grid,report.tasks);
  }
  if(plan.reviews?.length)drawReviewDates(page,plan.reviews);
  projectDetails(page,opened,keys);
}

function projectProgress(page,heading,{counts,total}){
  const panel=add(page,"div","statusFilters");
  panel.hidden=true;
  panel.id="overview-status";
  const value=completionPercent(counts.Done,total);
  const label=counts.Done+" of "+total+" done";
  const toggle=button(heading,"progressToggle",value+"% complete, "+label+". Filter tasks by status",()=>{
    panel.hidden=!panel.hidden;
    toggle.setAttribute("aria-expanded",String(!panel.hidden));
  });
  toggle.setAttribute("aria-expanded","false");
  toggle.setAttribute("aria-controls",panel.id);
  add(toggle,"strong","",value+"%");
  projectBar(toggle,counts.Done,total,"Completed tasks");
  add(toggle,"span","",label);
  for(const [status,text] of [["Done","Done"],["In progress","Active"],["Planned","Planned"],["Blocked","Blocked"]]){
    const filter=button(panel,"statusFilter",counts[status]+" "+text,()=>{
      const tab=viewKeys().includes("list")?"list":"gantt";
      resetWorkFilters();
      workFilters.Status.value=status;
      get("filter").value="all";
      get("filter").onchange();
      selectSection(tab);
      get(tab+"Tab").focus();
    });
    filter.disabled=!counts[status];
    add(filter,"b","",counts[status]);
    add(filter,"span","",text);
  }
}
function projectBar(parent,done,total,label){
  const meter=add(parent,"progress");
  meter.max=total||1;
  meter.value=done;
  meter.setAttribute("aria-label",label);
}

function overviewSection(grid,title){
  const block=add(grid,"section","overviewBlock");
  const head=add(block,"div","overviewHead");
  add(head,"h3","",title);
  return block;
}
// Only materialize the short list until the user explicitly expands it.
function overviewList(block,rows,limit,renderRow){
  const list=add(block,"div");
  rows.slice(0,limit).forEach((row,i)=>renderRow(list,row,i));
  if(rows.length<=limit)return;
  const more="All "+rows.length;
  const toggle=action(block.firstChild,more,()=>{
    const expanded=toggle.getAttribute("aria-expanded")==="true";
    if(expanded){
      while(list.children.length>limit)list.lastChild.remove();
    }else rows.slice(limit).forEach((row,i)=>renderRow(list,row,i+limit));
    toggle.textContent=expanded?more:"Show less";
    toggle.setAttribute("aria-label",toggle.textContent);
    toggle.setAttribute("aria-expanded",String(!expanded));
  },"overviewLink");
  toggle.setAttribute("aria-expanded","false");
}

function projectAttention(grid,work,outputs,schedule){
  const block=overviewSection(grid,"Up next");
  if(editing)overviewManager(block);
  const items=attentionItems(work,outputs);
  const order=["Blocked","In review","Decision","Active","Ready","Waiting"];
  items.sort((a,b)=>order.indexOf(a.label)-order.indexOf(b.label)||(a.date||"~").localeCompare(b.date||"~"));
  if(items.some(item=>item.label==="Blocked"||item.label==="In review"))block.querySelector("h3").textContent="Needs attention";
  if(!items.length){
    if(editing&&schedule&&!work.length&&!previewSession){
      action(block,"Add your first task",()=>showTask(),"overviewLink");
    }else add(block,"p","helper",work.length&&work.every(t=>t.status==="Done")?"All tasks complete.":"No items need attention.");
    return;
  }
  overviewList(block,items,3,(list,{label,name,owner,date,open})=>{
    const responsibility=owner||(editing?"Unassigned":"");
    const row=button(list,"overviewRow",[name,label,responsibility,shortDate(date)].filter(Boolean).join(", "),open);
    const status=add(row,"span","overviewStatus",label);
    status.dataset.state=label;
    add(row,"span","overviewTask",name);
    add(row,"span","overviewOwner",responsibility);
    if(date)add(row,"time","",overviewDay(date)).dateTime=date;
    row.title=row.getAttribute("aria-label");
  });
}
function openOverviewTask(task){
  showTask(tasks.find(item=>item.id===task.id));
}

// Name the year once a plan is long enough to repeat a month.
function repeatsMonths(){
  const [from,to]=bounds(plan);
  return to>=Number(from.slice(0,4))+1+from.slice(4);
}
function overviewDay(date){
  return repeatsMonths()?shortDate(date):shortDate(date).split(",")[0];
}

function projectStreams(grid){
  const names=sectionNames(plan);
  const operation=plan.type==="role";
  if(!names.length&&!(operation&&editing&&tabLevel("list")==="edit"))return;
  const block=overviewSection(grid,operation?"Responsibilities":"Workstreams");
  if(!names.length)action(block,"Add a responsibility",()=>showSection(),"overviewLink");
  overviewList(block,names,3,(list,name,i)=>{
    const {done,total}=phaseRows.get(name);
    const row=button(list,"workstream",name+", "+done+" of "+total+" done",()=>{
      resetWorkFilters();
      openWorkstream(i);
    });
    row.title=name;
    add(row,"span","",name);
    add(row,"small","",done+"/"+total);
    projectBar(row,done,total,name+" completion");
  });
}

function projectDates(grid,work){
  const milestones=work.filter(t=>singleDay(t)&&t.status!=="Done").sort((a,b)=>a.start.localeCompare(b.start));
  if(!milestones.length)return;
  const block=overviewSection(grid,"Key dates");
  overviewList(block,milestones,3,(list,task)=>{
    const date=shortDate(task.start);
    const owner=editing?task.assignee||"Unassigned":task.lead;
    const label=[date,task.name,kinds.get(task.kind),owner].filter(Boolean).join(", ");
    const row=button(list,"overviewDate",label,()=>openOverviewTask(task));
    add(row,"time","",overviewDay(task.start)).dateTime=task.start;
    add(row,"span","overviewTask",task.name);
    row.title=row.getAttribute("aria-label");
  });
}

function projectTeam(head,schedule){
  const members=add(head,"div","overviewMembers");
  const count=plan.team.length;
  if(!count)action(members,"Build team",()=>selectSection("team"),"overviewLink");
  const roster=plan.type==="project"?plan.team:[...plan.team].sort((a,b)=>a.name.localeCompare(b.name));
  for(const person of roster.slice(0,4)){
    const agent=person.type==="agent";
    const load=editing&&schedule?memberTasks(scopedPlan,person.name).length:null;
    const assigned=load===null?"":load+(load===1?" task":" tasks");
    const label=[person.name,agent?"AI teammate":"Person",person.role,assigned].filter(Boolean).join(" · ");
    const row=button(members,"workLink",label,()=>editing?openTeamMember(person.name):selectSection("team"));
    row.title=label;
    const initials=person.name.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join("").toUpperCase();
    add(row,"span",agent?"agentAvatar":"humanAvatar",initials);
  }
  if(count>4){
    const more=button(members,"workLink","View all "+count+" members",()=>selectSection("team"));
    more.title=more.getAttribute("aria-label");
    add(more,"span","moreMembers","+"+(count-4));
  }
}

function projectDetails(page,opened,keys){
  const area=add(page,"div","projectDetails");
  function part(label,id){
    const heading=add(area,"h3");
    const panel=add(area,"div","detailPanel");
    panel.id=id;
    const toggle=action(heading,label,()=>{
      const show=panel.hidden;
      for(const other of area.querySelectorAll(".detailToggle")){
        other.setAttribute("aria-expanded","false");
        get(other.getAttribute("aria-controls")).hidden=true;
      }
      panel.hidden=!show;
      toggle.setAttribute("aria-expanded",String(show));
      if(show)panel.scrollIntoView({block:"nearest"});
    },"detailToggle");
    toggle.setAttribute("aria-controls",id);
    toggle.setAttribute("aria-expanded",String(opened===id));
    panel.hidden=opened!==id;
    return panel;
  }
  const brief=part(overviewType()+" brief","overview-brief");
  const dates=add(brief,"div","briefDates");
  if(plan.type==="role"&&editing)dates.textContent=get("weekStart").selectedOptions[0]?.textContent||"";
  else for(const date of bounds(plan)){
    if(dates.children.length)dates.append(" – ");
    add(dates,"time","",shortDate(date)).dateTime=date;
  }
  add(brief,"p","",plan.objective||"No objective yet.").id="objective";
  for(const item of plan.briefSections??[]){
    add(brief,"h4","",item.title);
    add(brief,"p","reviewText",item.body);
  }
  const strategy=plan.type==="role"?"Job description":plan.type==="campaign"?"Audience and approach":"Scope and approach";
  for(const [label,text] of [[strategy,plan.strategy],["Success measure",plan.target]]){
    if(!text)continue;
    add(brief,"h4","",label);
    add(brief,"p","",text);
  }
  if(editing&&plan.type==="role")operationTeam(brief);
  if(editing&&plan.type==="campaign")campaignMaterials(brief);
  const links=editing&&tabLevel("overview")==="edit";
  const library=keys.includes("library")&&plan.library?.items?.length;
  if(links||library){
    const resources=part("Resources","overview-resources");
    if(library)action(resources,"View "+overviewType().toLowerCase()+" documents →",()=>selectSection("library"),"overviewLink");
    if(links)overviewEditActions(area,resources);
  }
}
