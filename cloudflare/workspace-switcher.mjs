// A switch is a document navigation. Each tab keeps its own workspace and
// requests only the information for that view, including on a direct visit.
const workspacePath=id=>id?home+"/spaces/"+id:home;

function workspaceSwitcher(workspaces,active){
  const brand=document.querySelector(".workspaceLink");
  const menu=document.createElement("details");
  menu.id="workspaceSwitcher";
  const toggle=node(menu,"summary");
  const name=workspaces.find(w=>w.id===active)?.name??"RUDI";
  toggle.setAttribute("aria-label","Switch workspace, current workspace "+name);
  toggle.title="Switch workspace";
  toggle.append(brand.querySelector("img"));
  node(toggle,"span",active?name:"Workforce");
  const options=node(menu,"div",undefined,"accountOptions");
  node(options,"small","Switch workspace");
  for(const space of [{name:"RUDI"},...workspaces]){
    const a=link(options,space.name,workspacePath(space.id));
    if(space.id===active)a.setAttribute("aria-current","page");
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

async function portalWorkspace(id){
  const read=()=>request("workspace",{id});
  const data=await read();
  const {email,current,workspaces}=data;
  document.body.classList.add("dashboard","dedicated");
  document.title=current.name+" · RUDI Workforce";
  accountMenu(email,true);
  document.querySelector("#accountMenu a").textContent="RUDI settings";
  document.querySelector("#profileRole").textContent=current.name+" workspace owner";
  workspaceSwitcher(workspaces,id);
  heading(current.name);
  node(root,"p","Projects and files stay in "+current.name+". Each opens in a new tab.");
  const tools=node(root,"div",undefined,"listTools");
  node(tools,"h2","Projects");
  function open(parent,title,action,cls){
    const a=link(parent,title,workspacePath(id)+"/"+action,cls);
    a.target="_blank";
    a.rel="noopener noreferrer";
    a.setAttribute("aria-label",title+" (opens in a new tab)");
    return a;
  }
  if(current.portfolio)open(tools,"Portfolio Gantt ↗","portfolio");
  const project=open(root,current.project,"project","workspaceProject");
  node(project,"span","Open project ↗");
  if(current.portfolio)node(root,"p","Use Portfolio Gantt to see all your projects in "+current.name+".");
  document.addEventListener("visibilitychange",async()=>{
    if(document.hidden)return;
    try{
      if(JSON.stringify(await read())!==JSON.stringify(data))location.reload();
    }catch{location.reload()}
  });
}
