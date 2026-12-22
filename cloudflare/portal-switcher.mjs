// Never carry private project names or navigation into downloaded copies.
template.querySelector("#portalProjects")?.remove();
if(cloudflareProject&&plan&&get("portalProjects")){
  if(location.hash==="#gantt"){section="gantt";render();}
  const projects=JSON.parse(get("portalProjects").textContent);
  get("portalProjects").remove();
  if(projects.length>1){
    const picker=add(document.querySelector("header .actions"),"select","portalPicker");
    picker.setAttribute("aria-label","Switch project");
    picker.title="Switch project";
    const hint=add(picker,"option","","Projects");
    hint.value="";
    hint.disabled=true;
    for(const item of projects){
      const path="/projects/"+item.slug;
      const current=location.pathname===path;
      const option=add(picker,"option","",item.name+(current?" (current)":""));
      option.value=path;
      option.disabled=current;
    }
    picker.value="";
    get("accessSettings").before(picker);
    picker.onchange=()=>{
      const path=picker.value;
      picker.value="";
      if(!path)return;
      if(unsaved||failed){
        notice("Finish saving before switching projects.",false);
        return;
      }
      location.assign(path+(section==="gantt"?"#gantt":""));
    };
  }
}
