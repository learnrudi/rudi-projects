// Personal uses the Work dashboard's sections, rows, progress bars and counts.
// Its tasks stay browser-local and never need a synthetic initiative.
function personalOverview({tasks,routines,groups,complete,composer,row,projectRow,filter}){
  const top=node(root,"div",undefined,"overviewTop");
  personalFilter(top,"overview",filter);
  node(top,"span",updatedLabel(dayKey()+"T12:00"),"todayLabel");
  const actions=node(top,"div",undefined,"createActions");
  const menu=node(actions,"details",undefined,"createMenu");
  const summary=node(menu,"summary","+ New");
  const options=node(menu,"div");
  for(const [label,tab] of [["New task","tasks"],["New project","projects"],["New routine","routines"]]){
    const a=link(options,label,"#"+tab);
    a.onclick=event=>{
      if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      menu.open=false;
      window.addEventListener("hashchange",()=>root.querySelector(".personalAdd input")?.focus(),{once:true});
    };
  }
  menu.onkeydown=event=>{
    if(event.key==="Escape"){menu.open=false;summary.focus()}
  };
  menu.onfocusout=event=>{if(event.relatedTarget&&!menu.contains(event.relatedTarget))menu.open=false};
  const layout=node(root,"div",undefined,"overviewLayout");
  const work=surface(layout,"My tasks","#tasks","View tasks →");
  const projects=surface(layout,"Projects","#projects","View projects →");
  const daily=surface(layout,"Daily routines","#routines","View routines →");
  const totals=surface(layout,"Summary");
  function preview(box,list,empty,render){
    if(!list.length)node(box,"p",empty);
    for(const item of list.slice(0,4))render(box,item,true);
  }
  const all=[...tasks,...routines];
  const done=all.filter(complete).length;
  const matching=item=>!filter||complete(item)===(filter==="done");
  const state=filter==="done"?"completed":"open";
  preview(work,tasks.filter(matching),filter?"No "+state+" tasks.":"No tasks yet.",row);
  composer(work,"task");
  preview(projects,groups,"No projects yet.",projectRow);
  preview(daily,routines.filter(matching),filter?"No "+state+" routines.":"No daily routines yet.",row);
  const metrics=node(totals,"div",undefined,"metrics");
  metric(metrics,"Open tasks",all.length-done,()=>location.assign("#tasks/open"));
  metric(metrics,"Completed tasks",done,()=>location.assign("#tasks/done"));
  metric(metrics,"Projects",groups.length,()=>location.assign("#projects"));
  metric(metrics,"Daily routines",routines.length,()=>location.assign("#routines"));
}

function personalFilter(parent,tab,filter){
  const toggle=node(parent,"div",undefined,"switchView");
  toggle.setAttribute("role","group");
  toggle.setAttribute("aria-label","Task status");
  for(const [name,id] of [["All",""],["Open","open"],["Done","done"]]){
    const a=link(toggle,name,"#"+tab+(id?"/"+id:""));
    if(id===filter)a.setAttribute("aria-current","page");
  }
}

function personalCollection({view,project,filter,entries,complete,composer,row,projectRow}){
  const groups=view==="projects"&&!project;
  const routines=view==="routines";
  const top=node(root,"div",undefined,"pageHeading personalTools");
  if(groups)node(top,"h2",countLabel(entries.length,"project"));
  else if(project)link(top,"← All projects","#projects");
  else personalFilter(top,view,filter);
  composer(top,groups?"project":routines?"routine":"task");
  const list=node(root,"div",undefined,"planList");
  if(groups){
    listHead(list,"planGrid personalProjects",["Project","Tasks done","Views",""]);
    for(const group of entries)projectRow(list,group);
    if(!entries.length)node(list,"p","No projects yet. You can add tasks directly in My tasks.");
    return;
  }
  const labels=routines?["Routine","Repeats","Status",""]:["Task",project?"Type":"Project or routine","Status",""];
  listHead(list,"planGrid personalTasks",labels);
  const matches=entries.filter(item=>!filter||complete(item)===(filter==="done"));
  for(const item of matches)row(list,item);
  if(!matches.length)node(list,"p",filter?"No matching tasks.":routines?"Daily routines appear in My tasks and start fresh each day.":"No tasks yet.");
}
