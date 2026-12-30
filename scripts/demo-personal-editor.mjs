// Loaded only by the static demo. Never fall back to an example or Work draft.
function openPersonalProject(){
  try{
    const id=new URLSearchParams(location.search).get("personal");
    const read=()=>{
      const state=personalRead();
      const project=state.items.find(item=>item.kind==="project"&&item.id===id);
      if(!project)throw Error("Missing personal project");
      return {...state,project};
    };
    let state=read();
    plan=personalSchedule(state.items,state.project);
    section="gantt";
    storeForPage={
      peek(){
        const current=read();
        return personalSchedule(current.items,current.project);
      },
      save(next){
        try{
          const items=personalScheduledItems(state.items,state.project,next);
          const raw=personalWrite(state.raw,items);
          if(raw===null)return false;
          state={items,raw,project:items.find(item=>item.id===id)};
          return true;
        }catch{return false}
      }
    };
    storageMessage("Personal · Saved only in this browser");
    return true;
  }catch{
    document.body.replaceChildren();
    const area=add(document.body,"div","personalMissing");
    add(area,"h2","","This personal project is unavailable in this browser.");
    add(area,"a","","Back to Personal projects").href="/workspace?personal#projects";
    return false;
  }
}

function personalProjectHeader(){
  document.body.classList.add("personalProject");
  const home="/workspace?personal";
  const list=home+"#projects";
  const projects=personalRead().items.filter(item=>item.kind==="project")
    .map(item=>({name:item.name,path:personalPath(item.id)}));
  projectMenu(projects,{
    gantt:()=>section==="gantt",
    canLeave:()=>{
      if(!unsaved)return true;
      notice("Save a copy before switching projects.");
      return false;
    },
    edit:showProject,links:{home,label:"Personal overview",portfolio:list}
  });
  const menu=get("projectMenu");
  menu.setAttribute("aria-label","Personal projects");
  menu.querySelector(".allProjects").remove();
  const jump=document.querySelector("#workspaceTabs .portfolioLink");
  jump.href=list;
  jump.title="Personal projects";
  jump.textContent="Projects";
  demoTabMenu();
  demoHeader(true);
  window.addEventListener("pageshow",event=>{
    if(event.persisted&&!unsaved&&!panel.open)location.reload();
  });
}
