// Each archived plan uses the existing read-only viewer in a separate document.
// The live editor's drafts, undo history and save token stay with the live plan.
const versionCatalog=get("versionMenu");
template.querySelector("#versionMenu")?.remove();
template.querySelector("body").removeAttribute("data-versions");
if(versionCatalog&&plan)installVersionHistory(JSON.parse(versionCatalog.textContent));

function installVersionHistory(initial){
  const {number}=initial;
  const base=location.pathname.replace(/\/versions\/\d+$/,"");
  const compact=matchMedia("(max-width: 999px)");
  const heading=get("projectSettings").closest("h1");
  const clock=button(heading,"versionHistoryButton","Version history",toggle);
  clock.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2.4 7M3 5v6h6M12 7v5l3.5 2"/></svg>';
  clock.title="Version history";
  clock.setAttribute("aria-expanded","false");
  clock.setAttribute("aria-controls","versionHistory");
  if(!number){
    const command=action(more.querySelector(".commands"),"Version history",openHistory,"");
    get("workspaceSettings").after(command);
  }
  const drawer=add(document.body,"aside","versionHistory");
  drawer.id="versionHistory";
  drawer.hidden=true;
  drawer.tabIndex=-1;
  drawer.setAttribute("aria-label","Version history");
  const top=add(drawer,"div","historyTop");
  add(top,"h2","","Version history");
  const close=previewButton(top,"close","Close version history",exitHistory,"historyIcon");
  const filter=add(drawer,"select","historyFilter");
  filter.setAttribute("aria-label","Filter versions");
  filter.add(new Option("All versions","all"));
  filter.add(new Option("Named versions","named"));
  const status=add(drawer,"div","historyStatus");
  status.setAttribute("role","status");
  const suggestionBox=add(drawer,"div","historySuggestion");
  const list=add(drawer,"div","historyList");
  const footer=add(drawer,"div","historyFooter");
  const popup=add(drawer,"div","historyMenu");
  popup.hidden=true;
  popup.setAttribute("role","group");
  popup.setAttribute("aria-label","Version actions");
  let menu=initial,trigger,busy=false,listedRevision;
  // A routine save can turn the top checkpoint into a previous version
  // while the owner has the sidebar open on a wide screen.
  if(!number)new MutationObserver(()=>{
    if(!drawer.hidden&&!busy&&!unsaved&&listedRevision!==revision)run(refresh);
  }).observe(get("storageNote"),{childList:true});
  const current=row=>number?row.number===number:row.current;
  const visible=()=>menu.rows;
  const summary=row=>"V"+row.number+(row.named||row.automatic?" · "+row.label:"");
  const controls={run,request,navigate,visible,summary,refresh,number};
  const versionActions=historyActions(controls);
  filter.onchange=renderHistory;
  list.onscroll=()=>hideActions();
  window.addEventListener("resize",()=>{if(!drawer.hidden){hideActions();fit()}});
  document.addEventListener("pointerdown",event=>{
    if(!popup.contains(event.target)&&!trigger?.contains(event.target))hideActions();
    if(!drawer.hidden&&compact.matches&&!drawer.contains(event.target)&&!panel.open)exitHistory();
  });
  document.addEventListener("keydown",event=>{
    if(drawer.hidden||panel.open||event.key!=="Escape"||event.defaultPrevented)return;
    if(trigger)hideActions(true);
    else exitHistory();
  });
  if(number){
    installHistoryDetails();
    const banner=add(document.querySelector("header"),"aside","historyPreview");
    banner.setAttribute("aria-label","Saved version");
    const preview=add(banner,"strong");
    const selected=menu.rows.find(current);
    preview.textContent=summary(selected);
    if(!selected.current)action(banner,"Restore this version",()=>versionActions.restore(selected),"viewAction");
    else action(banner,"Open current version",exitHistory,"viewAction");
    storageMessage("Read only · Agents work on the current version");
    document.title="V"+number+" · "+plan.name+" · RUDI Workspace";
  }
  const jump=/^#versions(?:-(named))?(?:-(overview|gantt|list|custom-decisions|deliverables))?$/.exec(location.hash);
  if(jump?.[1])filter.value="named";
  if(jump?.[2])selectSection(jump[2],true);
  if(!panel.open&&(jump||number&&!compact.matches))openHistory();

  function fit(){
    document.querySelector(".page").inert=!drawer.hidden&&compact.matches;
  }
  function toggle(event){
    if(drawer.hidden)openHistory(event);
    else exitHistory();
  }
  function openHistory(event){
    more.open=false;
    drawer.hidden=false;
    document.body.classList.add("historyOpen");
    clock.setAttribute("aria-expanded","true");
    fit();
    // Navigation loads a fresh document. Enter the region without highlighting
    // Close on every version change. Keyboard open still lands on a control.
    const target=event?.detail===0?close:drawer;
    target.focus({preventScroll:true});
    if(number)renderHistory();
    else {
      suggestionBox.replaceChildren();
      list.replaceChildren();
      footer.replaceChildren();
      run(refresh);
    }
  }
  function exitHistory(){
    if(busy)return;
    if(number)return navigate(0);
    dismiss();
  }
  function dismiss(){
    hideActions();
    drawer.hidden=true;
    document.body.classList.remove("historyOpen");
    clock.setAttribute("aria-expanded","false");
    if(location.hash.startsWith("#versions"))history.replaceState(history.state,"",location.pathname+location.search);
    fit();
    clock.focus();
  }
  function navigate(value,keep=false){
    const tab=["overview","gantt","list","custom-decisions","deliverables"].includes(section)?section:"overview";
    const hash=keep&&!compact.matches?"versions-"+(filter.value==="named"?"named-":"")+tab:tab;
    if(!number&&!value){
      history.replaceState(history.state,"",base+"#"+hash);
      return location.reload();
    }
    location.assign(base+(value?"/versions/"+value:"")+"#"+hash);
  }
  function selectRow(row){
    if(busy)return;
    if(!number&&row.current)return exitHistory();
    if(number&&number===row.number&&!row.current){
      if(compact.matches)dismiss();
      return;
    }
    run(async()=>navigate(row.current?0:row.number,true));
  }
  async function request(action,options={}){
    const guard=action==="list"?{revision}:{revision:menu.stamp,head:menu.head};
    let response;
    try{
      response=await fetch(base+"/versions",{...sameOriginPost,signal:AbortSignal.timeout(30000),
        headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...guard,...options})});
    }catch{throw Error("Connection interrupted. Reopen version history to check the latest saved state.")}
    if(!response.ok)throw Error(versionErrors[response.status]??"Version unavailable. Reopen version history.");
    return response.json();
  }
  async function run(work){
    if(busy)return;
    busy=true;
    status.textContent="";
    const dialog=panel.open?content.querySelector(".versionReport"):null;
    const error=dialog?.querySelector("[role=status]");
    if(error)error.textContent="";
    if(dialog)dialog.inert=true;
    drawer.setAttribute("aria-busy","true");
    const prevent=event=>event.preventDefault();
    if(dialog){
      panel.addEventListener("cancel",prevent);
      get("closeDetails").disabled=true;
    }
    try{
      await pending;
      if(unsaved||saveProblem||failed)throw Error("Finish saving the current plan before switching versions.");
      await work();
    }catch(e){
      if(error&&panel.open)error.textContent=e.message;
      else if(!drawer.hidden)status.textContent=e.message;
      else notice(e.message);
    }finally{
      drawer.removeAttribute("aria-busy");
      if(dialog){
        dialog.inert=false;
        panel.removeEventListener("cancel",prevent);
        get("closeDetails").disabled=false;
      }
      busy=false;
    }
  }
  async function refresh(){
    if(number)return location.reload();
    const requested=revision;
    menu=(await request("list")).menu;
    listedRevision=requested;
    if(revision!==requested)return refresh();
    renderHistory();
  }
  function renderHistory(){
    hideActions();
    list.replaceChildren();
    footer.replaceChildren();
    suggestionBox.replaceChildren();
    if(!number&&menu.suggestion){
      const item=menu.suggestion;
      add(suggestionBox,"span","historySuggestionTitle","Agent suggestion · V"+item.number);
      add(suggestionBox,"strong","",item.label);
      action(suggestionBox,"Review suggestion",()=>versionActions.reviewSuggestion(item));
    }
    let month,active;
    for(const row of visible()){
      if(filter.value==="named"&&!row.named)continue;
      const date=row.saved_at&&new Date(row.saved_at);
      const group=date?date.toLocaleDateString(undefined,{month:"long",year:"numeric"}):"Today";
      if(group!==month)add(list,"h3","",month=group);
      const item=add(list,"div","historyRow");
      const id=row.number?"V"+row.number:"current version";
      const entry=button(item,"historyEntry","View "+id,()=>selectRow(row));
      if(current(row)){
        entry.setAttribute("aria-current","true");
        active=item;
      }
      const line=add(entry,"span","historyTime");
      add(line,"strong","",date?date.toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"Latest changes");
      if(row.number)add(line,"span","historyNumber",id);
      if(row.current)add(entry,"span","historyCurrent","Current version");
      if(row.named||row.automatic)add(entry,"span","historyName",row.label);
      add(entry,"span","historyActor",row.agent?"Agent · Automatic":row.automatic?"Automatic":row.mine?"You":"Workspace");
      const dots=button(item,"historyIcon","More actions for "+id,()=>showActions(dots,row));
      controlIcon(dots,"more");
      dots.setAttribute("aria-expanded","false");
    }
    if(!list.children.length)add(list,"p","","No named versions yet. Choose All versions to name one.");
    if(menu.trash)action(footer,"Recover "+menu.trash+" version"+(menu.trash===1?"":"s")+" from Trash",versionActions.recover);
    active?.scrollIntoView({block:"nearest"});
  }
  function hideActions(focus=false){
    if(!trigger)return;
    popup.hidden=true;
    trigger.setAttribute("aria-expanded","false");
    if(focus)trigger.focus({preventScroll:true});
    trigger=null;
  }
  function showActions(dots,row){
    const previous=trigger;
    hideActions();
    if(previous===dots||busy)return;
    trigger=dots;
    dots.setAttribute("aria-expanded","true");
    popup.replaceChildren();
    function choice(label,handler){
      action(popup,label,()=>{hideActions(true);handler(row)},"");
    }
    if(!row.current)choice("Restore this version",versionActions.restore);
    choice("Name this version",versionActions.name);
    choice("Make a copy",versionActions.copy);
    if(!row.current)choice("Delete this and older versions",versionActions.trash);
    if(row.number){
      if(!row.current)choice("Compare versions",versionActions.compare);
      choice("View saved details",versionActions.details);
    }
    popup.hidden=false;
    const rect=dots.getBoundingClientRect();
    popup.style.top=Math.max(8,Math.min(rect.bottom,innerHeight-popup.offsetHeight-12))+"px";
    popup.firstChild.focus({preventScroll:true});
  }
}

// The viewer normally omits private dependency names. In an owner snapshot
// both ends of a local link are available. Never resolve an outside plan.
function installHistoryDetails(){
  const byId=new Map(plan.tasks.map(task=>[task.id,task]));
  const show=previewTask;
  function links(task){
    const needs=task.needs.map(id=>byId.get(id)).filter(Boolean);
    const dependents=plan.tasks.filter(other=>!other.retired&&other.needs.includes(task.id));
    if(task.priority)add(content,"p","reviewText","Priority · "+task.priority);
    for(const [title,items] of [["Depends on",needs],["Required by",dependents]]){
      if(!items.length)continue;
      add(content,"h3","",title);
      for(const item of items)add(content,"p","reviewText",item.name+" · "+item.status);
    }
  }
  previewTask=task=>{
    show(task);
    links(task);
  };
  // Deep links may have opened their task before the hosted script ran.
  if(panel.open&&panel.classList.contains("taskReview")&&byId.has(returnTask))links(byId.get(returnTask));
}
