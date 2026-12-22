// The same title disclosure and destinations serve both the editor and portfolio.
function projectMenu(projects,{gantt,canLeave,edit}){
  const button=document.getElementById("projectSettings");
  const title=document.getElementById("title");
  const menu=document.createElement("nav");
  menu.className="commands projectMenu";
  menu.id="projectMenu";
  menu.popover="auto";
  menu.setAttribute("aria-label","Project navigation");
  document.body.append(menu);
  const portfolio="/projects/portfolio/gantt";
  const destinations=[];
  function append(tag,cls,text){
    const item=document.createElement(tag);
    item.className=cls;
    item.textContent=text;
    menu.append(item);
    return item;
  }
  function destination(path,name){
    const link=append("a","destination",name);
    const current=location.pathname===path;
    link.href=path;
    if(current)link.setAttribute("aria-current","page");
    link.onclick=event=>{
      if(current||!canLeave())event.preventDefault();
      menu.hidePopover();
    };
    destinations.push({link,path});
    return link;
  }
  destination(portfolio,"Portfolio Gantt").classList.add("allProjects");
  append("div","commandLabel","Projects");
  for(const project of projects)destination("/projects/"+project.slug,project.name);
  if(edit){
    const action=append("button","editBrief","Edit project brief and dates");
    action.type="button";
    action.onclick=()=>{menu.hidePopover();edit()};
  }
  function position(){
    const box=button.getBoundingClientRect();
    menu.style.left=Math.max(8,Math.min(box.left-10,innerWidth-menu.offsetWidth-8))+"px";
    menu.style.top=box.bottom+6+"px";
  }
  button.onclick=null;
  button.popoverTargetElement=menu;
  button.removeAttribute("aria-haspopup");
  button.setAttribute("aria-controls",menu.id);
  const label=()=>{
    button.title="Switch project";
    button.setAttribute("aria-label","Switch project, "+title.textContent);
  };
  label();
  new MutationObserver(label).observe(title,{childList:true});
  menu.onbeforetoggle=event=>{
    const open=event.newState==="open";
    button.setAttribute("aria-expanded",String(open));
    if(!open)return;
    for(const {link,path} of destinations){
      link.href=path+(path!==portfolio&&gantt()?"#gantt":"");
      if(link.hasAttribute("aria-current"))link.textContent=title.textContent;
    }
    requestAnimationFrame(position);
  };
  window.addEventListener("resize",()=>{if(menu.matches(":popover-open"))position()});
  const options=Array.from(menu.querySelectorAll("a,button"));
  const keys=event=>{
    if(!["ArrowUp","ArrowDown"].includes(event.key))return;
    event.preventDefault();
    if(!menu.matches(":popover-open"))menu.showPopover({source:button});
    const index=options.indexOf(event.target);
    const step=event.key==="ArrowDown"?1:-1;
    options[index<0?(step>0?0:options.length-1):(index+step+options.length)%options.length].focus();
  };
  button.addEventListener("keydown",keys);
  menu.onkeydown=keys;
  return portfolio;
}
