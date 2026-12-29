// Keep the existing save guard on both direct links and menu choices.
function mountProjectPicker(projects,links){
  if(location.hash==="#gantt"){
    if(plan.type==="role")chosenWeek="";
    section="gantt";
    render();
    if(links?.portfolio==="/workspace/portfolio")setExpansion(false);
  }
  const canLeave=()=>{
    if(!unsaved&&!failed)return true;
    notice("Finish saving before switching initiatives.",false);
    return false;
  };
  if(projects.length<2||links?.shared){
    if(links?.home&&(links.shared||document.body.dataset.clientPortal)){
      const strip=get("workspaceTabs");
      const jump=add(strip,"a","workspaceHome",links.shared?"Portfolio":"Workspace");
      jump.href=links.home;
      jump.onclick=event=>{if(!canLeave())event.preventDefault()};
      strip.prepend(jump);
    }
    return;
  }
  projectMenu(projects,{gantt:()=>section==="gantt",canLeave,edit:showProject,links});
}

// Never carry private project names or navigation into downloaded copies.
template.querySelector("#portalProjects")?.remove();
if(cloudflareProject&&plan&&get("portalProjects")){
  const data=JSON.parse(get("portalProjects").textContent);
  get("portalProjects").remove();
  if(Array.isArray(data))mountProjectPicker(data);
  else mountProjectPicker(data.projects,data.links);
}
