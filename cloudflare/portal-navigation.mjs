// The same title disclosure and destinations serve both the editor and portfolio.
function projectPath(project){
  return project.path??"/projects/"+project.slug;
}
// Both surfaces get the same Portfolio link, picker and title disclosure.
function projectMenu(projects,{gantt,canLeave,edit,links={}}){
  const button=document.getElementById("projectSettings");
  const title=document.getElementById("title");
  const menu=document.createElement("nav");
  menu.className="commands projectMenu";
  menu.id="projectMenu";
  menu.popover="auto";
  menu.setAttribute("aria-label","Initiative navigation");
  document.body.append(menu);
  const portfolio=links.portfolio??"/projects/portfolio/gantt";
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
    const current=location.pathname+location.search===path;
    link.href=path;
    if(current)link.setAttribute("aria-current","page");
    link.onclick=event=>{
      if(current||!canLeave())event.preventDefault();
      menu.hidePopover();
    };
    destinations.push({link,path});
    return link;
  }
  if(links.home){
    const home=append("a","menuHome",links.label);
    home.href=links.home;
    home.onclick=event=>{if(!canLeave())event.preventDefault()};
  }
  const workspace=portfolio==="/workspace/portfolio";
  if(!workspace)destination(portfolio,"Portfolio Gantt").classList.add("allProjects");
  const heading=append("div","commandLabel",links.sample?"Examples":"Initiatives");
  const search=projects.length>=8?append("input","projectSearch",""):null;
  const list=append("div","projectList","");
  for(const project of projects)list.append(destination(projectPath(project),project.name));
  const optionsList=Array.from(list.children);
  if(search){
    search.type="search";
    search.placeholder="Search initiatives";
    search.setAttribute("aria-label",search.placeholder);
    search.autocomplete="off";
    heading.setAttribute("aria-live","polite");
    search.oninput=()=>{
      const query=search.value.trim().toLowerCase();
      let matches=0;
      for(const link of optionsList){
        link.hidden=!link.textContent.toLowerCase().includes(query);
        if(!link.hidden)matches++;
      }
      heading.textContent=matches?"Initiatives · "+matches:"No matching initiatives";
      list.scrollTop=0;
    };
  }
  if(edit){
    const action=append("button","editBrief","Edit initiative brief and dates");
    action.type="button";
    action.onclick=()=>{menu.hidePopover();edit()};
  }
  const strip=get("workspaceTabs");
  const jump=add(strip,"a","portfolioLink","Portfolio");
  const dashboard=links.home&&!links.sample;
  jump.href=dashboard?links.home+"#portfolio":portfolio;
  jump.title=dashboard?"All Initiatives":"Open portfolio Gantt";
  if(!dashboard&&location.pathname===portfolio)jump.setAttribute("aria-current","page");
  jump.onclick=event=>{if(!canLeave())event.preventDefault()};
  const trigger=add(strip,"button","projectPicker");
  trigger.type="button";
  trigger.setAttribute("aria-label","Choose an initiative");
  trigger.append(button.querySelector("svg").cloneNode(true));
  strip.prepend(jump,trigger);
  revealSelectedTab();
  const triggers=[button,trigger];
  let anchor=button;
  function position(){
    const box=anchor.getBoundingClientRect();
    menu.style.maxHeight="max(80px, calc(100dvh - "+(box.bottom+14)+"px))";
    menu.style.left=Math.max(8,Math.min(box.left-10,innerWidth-menu.offsetWidth-8))+"px";
    menu.style.top=box.bottom+6+"px";
  }
  button.onclick=null;
  button.removeAttribute("aria-haspopup");
  for(const control of triggers){
    control.popoverTargetElement=menu;
    control.setAttribute("aria-controls",menu.id);
    control.addEventListener("click",()=>{anchor=control});
  }
  const label=()=>{
    button.title="Switch initiative";
    button.setAttribute("aria-label","Switch initiative, "+title.textContent);
  };
  label();
  new MutationObserver(label).observe(title,{childList:true});
  menu.onbeforetoggle=event=>{
    const open=event.newState==="open";
    for(const control of triggers)control.setAttribute("aria-expanded",String(open&&control===anchor));
    if(!open)return;
    list.scrollTop=0;
    for(const {link,path} of destinations){
      link.href=path+(path!==portfolio&&gantt()?"#gantt":"");
      if(link.hasAttribute("aria-current"))link.textContent=title.textContent;
    }
    if(search){
      search.value="";
      search.oninput();
    }
    requestAnimationFrame(()=>{
      if(!menu.matches(":popover-open"))return;
      position();
      if(search&&!menu.contains(document.activeElement)&&matchMedia("(pointer:fine)").matches)search.focus();
    });
  };
  window.addEventListener("resize",()=>{if(menu.matches(":popover-open"))position()});
  const keys=event=>{
    if(event.target===search&&event.key==="Enter"){
      event.preventDefault();
      optionsList.find(link=>!link.hidden)?.click();
      return;
    }
    if(!["ArrowUp","ArrowDown"].includes(event.key))return;
    event.preventDefault();
    if(!menu.matches(":popover-open")){
      anchor=event.currentTarget;
      menu.showPopover({source:anchor});
    }
    const options=Array.from(menu.querySelectorAll("a:not([hidden]),button,input"));
    if(event.target===search&&event.key==="ArrowDown"){
      optionsList.find(link=>!link.hidden)?.focus();
      return;
    }
    const index=options.indexOf(event.target);
    const step=event.key==="ArrowDown"?1:-1;
    options[index<0?(step>0?0:options.length-1):(index+step+options.length)%options.length].focus();
  };
  for(const control of triggers)control.addEventListener("keydown",keys);
  menu.onkeydown=keys;
}
