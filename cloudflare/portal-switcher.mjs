// Never carry private project names or navigation into downloaded copies.
template.querySelector("#portalProjects")?.remove();
if(cloudflareProject&&plan&&get("portalProjects")){
  if(location.hash==="#gantt"){section="gantt";render();}
  const projects=JSON.parse(get("portalProjects").textContent);
  get("portalProjects").remove();
  if(projects.length>1){
    const canLeave=()=>{
      if(!unsaved&&!failed)return true;
      notice("Finish saving before switching projects.",false);
      return false;
    };
    const trigger=add(get("workspaceTabs"),"button","projectPicker");
    trigger.type="button";
    trigger.setAttribute("aria-label","Choose a project");
    trigger.append(get("projectSettings").querySelector("svg").cloneNode(true));
    const portfolio=projectMenu(projects,{gantt:()=>section==="gantt",canLeave,edit:showProject,trigger});
    const jump=add(get("workspaceTabs"),"a","portfolioLink","Portfolio");
    jump.title="Open portfolio Gantt";
    jump.href=portfolio;
    get("workspaceTabs").prepend(jump,trigger);
    jump.onclick=event=>{if(!canLeave())event.preventDefault()};
  }
}
