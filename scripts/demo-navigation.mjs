// The title already opens the initiative picker. Keep the active tab and as many
// whole tabs as fit. Overflow items invoke the editor's own controls.
function demoTabMenu(){
  const strip=get("workspaceTabs");
  const more=add(strip,"button","demoMore","More");
  more.type="button";
  more.setAttribute("aria-label","More views");
  const menu=add(document.body,"div","commands projectMenu demoViews");
  menu.id="demoViews";
  menu.popover="auto";
  more.popoverTargetElement=menu;
  more.setAttribute("aria-controls",menu.id);
  function fit(){
    if(!strip.clientWidth)return;
    const tabs=[...strip.querySelectorAll('button[id$="Tab"]:not([hidden])')];
    for(const tab of tabs)tab.classList.remove("demoOverflow");
    more.hidden=true;
    if(strip.lastChild!==more)strip.append(more);
    strip.scrollLeft=0;
    if(strip.scrollWidth<=strip.clientWidth){
      if(menu.matches(":popover-open"))menu.hidePopover();
      return;
    }
    more.hidden=false;
    const hidden=[];
    tabs.reverse();
    if(strip.closest(".personalProject")){
      // Keep both schedule views reachable beside Projects on narrow phones.
      const priority=tab=>Number(["listTab","ganttTab"].includes(tab.id));
      tabs.sort((a,b)=>priority(a)-priority(b));
    }
    for(const tab of tabs){
      if(strip.scrollWidth<=strip.clientWidth)break;
      if(tab.getAttribute("aria-pressed")==="true")continue;
      tab.classList.add("demoOverflow");
      hidden.unshift(tab);
    }
    menu.replaceChildren();
    for(const tab of hidden){
      const item=add(menu,"button","",tab.textContent);
      item.type="button";
      item.onclick=()=>{
        menu.hidePopover();
        tab.click();
        fit();
        tab.focus({preventScroll:true});
      };
    }
    strip.scrollLeft=0;
  }
  menu.onbeforetoggle=e=>{
    const open=e.newState==="open";
    more.setAttribute("aria-expanded",String(open));
    if(open){
      const box=more.getBoundingClientRect();
      menu.style.top=box.bottom+4+"px";
      menu.style.right=Math.max(8,innerWidth-box.right)+"px";
      menu.style.left="auto";
      menu.style.maxHeight="max(80px, calc(100dvh - "+(box.bottom+12)+"px))";
    }
  };
  new ResizeObserver(fit).observe(strip);
  new MutationObserver(fit).observe(strip,{childList:true,subtree:true,attributes:true,attributeFilter:["aria-pressed"]});
  fit();
}

function demoHeader(personal=false){
  const logo=get("companyLogo");
  const home=document.createElement("a");
  home.className="demoHome";
  home.href=personal?"/workspace?personal":demoLinks.home;
  home.setAttribute("aria-label","RUDI Workspace overview");
  home.title="Workspace overview";
  home.onclick=event=>document.querySelector("#projectMenu .menuHome")?.onclick?.(event);
  logo.before(home);
  home.append(logo);
  demoSpaceSwitch(document.querySelector("header .actions"),personal,()=>editing&&!pristinePlan()?section:"");
  if(!personal)demoPortfolioLink();
}

function demoPortfolioLink(){
  const jump=document.querySelector("#workspaceTabs .portfolioLink");
  if(jump){
    jump.href=demoLinks.home+"#portfolio";
    jump.title="All initiatives";
  }
}
