// Keep only the last Work location for this tab. Personal data never goes in a link.
function demoSpaceSwitch(container,personal,activeTab=()=>""){
  const returnKey="rudi-demo:work-location";
  function previousWork(){
    try{
      const path=sessionStorage.getItem(returnKey);
      if(path){
        const url=new URL(path,location.origin);
        if(url.origin===location.origin&&["/","/portfolio","/workspace"].includes(url.pathname)&&!url.searchParams.has("personal"))
          return url.href;
      }
    }catch{ /* Direct visits and blocked storage return to Overview. */ }
    return "/workspace";
  }
  const group=document.createElement("div");
  group.className="spaceSwitch";
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Workspace switcher");
  for(const name of ["Work","Personal"]){
    const selected=(name==="Personal")===personal;
    const item=document.createElement(selected?"strong":"a");
    item.textContent=name;
    if(selected)item.setAttribute("aria-current","true");
    else if(personal)item.href=previousWork();
    else{
      item.href="/workspace?personal";
      item.addEventListener("click",()=>{
        const tab=activeTab();
        const hash=tab?"#"+(tab==="list"?"tasks":tab):location.hash;
        try{sessionStorage.setItem(returnKey,location.pathname+location.search+hash)}
        catch{ /* Switching remains available even when browser storage is off. */ }
      });
    }
    group.append(item);
  }
  container.prepend(group);
}
