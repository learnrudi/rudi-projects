// Switching leaves this origin before the destination resolves any projects.
function workspaceSwitcher(workspaces){
  const brand=document.querySelector(".workspaceLink");
  const menu=document.createElement("details");
  menu.id="workspaceSwitcher";
  const toggle=node(menu,"summary");
  toggle.setAttribute("aria-label","Switch workspace, current workspace RUDI");
  toggle.title="Switch workspace";
  toggle.append(brand.querySelector("img"));
  node(toggle,"span","Workspace");
  const options=node(menu,"div",undefined,"accountOptions");
  node(options,"small","Switch workspace");
  for(const space of [{name:"RUDI"},...workspaces]){
    const a=link(options,space.name,space.id?home+"/spaces/"+space.id:landing);
    if(space.id)a.rel="noreferrer";
    else a.setAttribute("aria-current","page");
  }
  brand.replaceWith(menu);
  menu.onkeydown=e=>{
    if(e.key==="Escape"&&menu.open){
      menu.open=false;
      toggle.focus({preventScroll:true});
    }
  };
  menu.onfocusout=e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget))menu.open=false};
  document.addEventListener("click",e=>{if(!menu.contains(e.target))menu.open=false});
}
