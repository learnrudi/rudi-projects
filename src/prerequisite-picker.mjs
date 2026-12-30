// Prerequisites in other projects. Only the local editor can read those projects. A saved
// file, a hosted plan and an access preview keep the links and show them as unavailable.
const canReadProjects=()=>shared&&!cloudflareProject&&!previewSession;
const projectReads=new Map();
const readPrerequisite=ref=>canReadProjects()?projectReads.get(prerequisiteKey(ref)):undefined;
function linkStates(t){
  return prerequisiteStates(t,plan.tasks.find(p=>p.id===t.parentId),readPrerequisite);
}
const onHold=t=>unmetPrerequisites(linkStates(t));

async function askProjects(path,body){
  let response,answer;
  try{
    response=await fetch(location.pathname+"/prerequisites"+path,{cache:"no-store",redirect:"error",
      ...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
    answer=await response.json();
  }catch{throw Error("Other projects can't be reached. Check that the local editor is still running.")}
  if(!response.ok)throw Error(answer.error);
  return answer;
}
let readTurn=0,lastTurn=0,redrawForm=()=>{};
async function refreshPrerequisites(){
  if(!canReadProjects()||!planHasPrerequisites(plan))return true;
  const turn=++readTurn,checkedAt=new Date().toISOString();
  try{
    const {reads}=await askProjects("");
    if(turn<lastTurn)return true;
    lastTurn=turn;
    projectReads.clear();
    for(const item of reads)projectReads.set(prerequisiteKey(item),{...item,checkedAt});
    return true;
  }catch{return false} // Earlier answers stop counting when they get old.
  finally{showHeldWork();redrawForm()}
}
// Switching tabs reveals the existing Overview. Keep it current even while hidden,
// but defer updates under an open form until the panel closes.
let shownStates="";
function showHeldWork(){
  if(!canReadProjects())return;
  markHeldRows();
  drawProgress();
  if(panel.open)return;
  const states=JSON.stringify(plan.tasks.filter(t=>hasPrerequisites(t)).map(t=>linkStates(t).map(({state,name,projectName,due})=>[state,name,projectName,due])));
  if(states===shownStates)return;
  shownStates=states;
  if(boardVisible())drawTaskLayout();
  if(viewKeys().includes("overview"))drawOverview();
}
function watchPrerequisites(){
  if(!canReadProjects())return;
  const check=()=>{if(document.visibilityState==="visible")refreshPrerequisites()};
  panel.addEventListener("close",showHeldWork);
  document.addEventListener("visibilitychange",check);
  setInterval(check,prerequisiteAge/3);
  check();
}
// Explain a refused link in the form. The save itself checks again.
async function checkPrerequisites(next){
  await pending;
  if(failed)throw Error("This plan is no longer connected. Save a copy, then reload before changing links.");
  await askProjects("/check",{revision,plan:next});
}

// Undo of a deletion can be refused too. Ask before the work is gone.
async function undoLimit(next){
  if(!canReadProjects()||!planHasPrerequisites(plan))return "";
  await pending;
  // A lost connection or a newer save stops the deletion too, so Undo is not the problem then.
  const {undo=true}=await askProjects("/check",{revision,plan:next,undo:true}).catch(()=>({}));
  return undo?"":" Undo won’t work until the other projects it depends on can be checked.";
}
// Undo can restore a link that closes a loop by now. Say so and keep the saved plan.
function restorePlan(before){
  if(!canReadProjects()||!planHasPrerequisites(before))return commit(before,true);
  const from=plan;
  notice("Checking other projects…");
  checkPrerequisites(before).then(()=>{
    // Someone can edit while the check is running. Their change wins. An open form holds the
    // plan as it was, so wait until it closes.
    if(plan!==from)return;
    if(panel.open)panel.addEventListener("close",()=>{if(plan===from)restorePlan(before)},{once:true});
    else commit(before,true);
  }).catch(error=>{if(plan===from)notice(error.message,true)});
}

function prerequisiteField(area,t,start,changed){
  const links=new Map((t.prerequisites??[]).map(ref=>[prerequisiteKey(ref),ref]));
  const live=canReadProjects(),parent=plan.tasks.find(p=>p.id===t.parentId);
  // Records of new choices. Background reads cover saved links only, and saving checks these again.
  const picked=new Map();
  function readLink(ref){
    const choice=picked.get(prerequisiteKey(ref));
    return readPrerequisite(ref)??(choice&&{...choice,checkedAt:new Date().toISOString()});
  }
  // The server opens only what this plan has saved, so a new choice has no way in yet.
  const openable=new Set(links.keys());
  let hidden=t.hiddenPrerequisites,checked=false,chosen=null,opened=false;
  const block=add(area,"div","prerequisites");
  add(block,"h3","","In other projects");
  const list=add(block,"ul","prerequisiteList");
  list.setAttribute("aria-label","Linked work in other projects");
  if(hasPrerequisites(parent))add(block,"p","helper","Also waits for the parent task’s requirements in other projects.");
  const states=()=>prerequisiteStates({start:start.value,prerequisites:[...links.values()],hiddenPrerequisites:hidden},undefined,readLink);
  const lastChecked=item=>new Date((projectReads.get(prerequisiteKey(item))??picked.get(prerequisiteKey(item))).checkedAt)
    .toLocaleTimeString([],{hour:"numeric",minute:"2-digit"}).replace(/\s/g,"\u00a0");
  // A background read can redraw the list while someone is using it. Keep their place. Only
  // removing a row moves them on to the next one, given as `next`.
  function draw(next){
    const place=list.contains(document.activeElement)?document.activeElement.dataset.place??null:null,shown=states();
    // Two projects can share a name. Only then does the ID help.
    const from=({project:key,projectName})=>projectName+
      (shown.some(other=>other.projectName===projectName&&other.project!==key)?" ("+key+")":"");
    list.replaceChildren();
    for(const item of shown){
      const row=add(list,"li"),text=add(row,"div");
      add(text,"b","",item.name??"Unavailable");
      add(text,"small","",item.name?[from(item),item.state,"Due "+shortDate(item.due)].join(" · "):
        "A requirement in another project can’t be checked. This work stays on hold.");
      if(item.name)add(text,"small","","Owner: "+(item.owner||"Unassigned")+" · Checked\u00a0"+lastChecked(item));
      if(item.warning)add(text,"small","warning","Finishes after this work starts");
      const key=item.name?prerequisiteKey(item):"";
      if(live&&openable.has(key)){
        // A plain link, so the browser's own keys and menus work. The server checks it again.
        const open=add(row,"a","textAction","Open");
        open.href=location.pathname+"/source/"+key;
        open.target="_blank";
        open.rel="noopener noreferrer";
        open.dataset.place="open "+key;
        open.setAttribute("aria-label","Open "+item.name+" in "+from(item)+" in a new tab");
      }
      if(!live||!item.name&&!checked)continue;
      const remove=action(row,"Remove",()=>{
        const at=[...list.querySelectorAll("button")].indexOf(remove);
        if(item.name)links.delete(prerequisiteKey(item));
        else{
          if(!confirm("Remove every requirement on this work item that can’t be checked? Other links stay."))return;
          for(const [key,ref] of links)if(!readLink(ref))links.delete(key);
          hidden=undefined;
        }
        draw(at);
      },"textAction");
      remove.dataset.place="remove "+key;
      remove.setAttribute("aria-label",item.name?"Remove "+item.name+" in "+from(item):"Remove unavailable requirements");
    }
    list.hidden=!list.children.length;
    if(place!==null){
      const buttons=[...list.querySelectorAll("button")],same=[...list.querySelectorAll("[data-place]")].find(el=>el.dataset.place===place);
      (same??(next===undefined?area.querySelector("summary"):
        buttons[Math.min(next,buttons.length-1)]??(project.disabled?area.querySelector("summary"):project))).focus();
    }
    for(const control of choices?.querySelectorAll("input")??[])control.checked=links.has(control.value);
    changed();
  }
  let project,search,choices,note;
  function drawChoices(){
    if(!chosen)return;
    const query=search.value.trim().toLowerCase();
    const matches=chosen.tasks.filter(item=>(item.name+" "+item.group).toLowerCase().includes(query));
    const limit=40;
    choices.replaceChildren();
    for(const item of matches.slice(0,limit)){
      const ref={workspace:chosen.workspace,project:chosen.project,task:item.id},key=prerequisiteKey(ref);
      const label=add(choices,"label","check"),control=add(label,"input");
      control.type="checkbox";
      control.value=key;
      control.checked=links.has(key);
      control.onchange=()=>{
        if(control.checked){
          const record={...ref,...item,projectName:chosen.projectName,revision:chosen.revision,checkedAt:chosen.checkedAt};
          links.set(key,ref);
          picked.set(key,record);
          projectReads.set(key,record);
        }else links.delete(key);
        // The chosen list above just changed height. Hold this row where the person clicked it.
        const top=control.getBoundingClientRect().top;
        draw();
        panel.scrollBy({top:control.getBoundingClientRect().top-top,behavior:"instant"});
      };
      const text=add(label,"span","",item.name);
      add(text,"small","",[kinds.get(item.kind),item.group,"Due "+shortDate(item.due),item.status].join(" · "));
    }
    note.textContent=!chosen.tasks.length?"No work items in this project yet.":!matches.length?"No matches. Try a different name.":
      matches.length>limit?"Showing "+limit+" of "+matches.length+". Search to narrow the list.":matches.length+(matches.length===1?" work item":" work items");
  }
  if(live){
    const label=drawerField(block,"Project",true);
    project=add(label,"select");
    add(project,"option","","Choose a project").value="";
    const find=drawerField(block,"Find a task or milestone",true);
    search=add(find,"input");
    search.type="search";
    search.oninput=drawChoices;
    // Enter searches. It must not save the whole form.
    search.onkeydown=event=>{if(event.key==="Enter")event.preventDefault()};
    choices=add(block,"div","choices");
    choices.setAttribute("role","group");
    note=add(block,"p","helper");
    note.setAttribute("role","status");
    find.hidden=true;
    project.onchange=async()=>{
      const id=project.value;
      chosen=null;
      search.value="";
      choices.replaceChildren();
      find.hidden=true;
      note.textContent=id?"Loading work items…":"";
      if(!id)return;
      const checkedAt=new Date().toISOString();
      try{
        const answer=await askProjects("/projects",{project:id});
        if(project.value!==id)return;
        chosen={...answer,checkedAt};
        choices.setAttribute("aria-label","Work items in "+answer.projectName);
        find.hidden=false;
        drawChoices();
      }catch(error){if(project.value===id)note.textContent=error.message}
    };
    // Ask only when someone opens this part of the form.
    area.addEventListener("toggle",async()=>{
      if(!area.open||opened)return;
      opened=true;
      checked=await refreshPrerequisites();
      draw();
      try{
        const {projects}=await askProjects("/projects");
        const names=[plan.name,...projects.map(row=>row.name)],repeated=name=>names.filter(other=>other===name).length>1;
        for(const row of projects)add(project,"option","",row.name+(repeated(row.name)?" ("+row.id+")":"")).value=row.id;
        if(!projects.length){project.disabled=true;note.textContent="No other projects in this workspace yet."}
      }catch(error){opened=false;note.textContent=error.message}
    });
  }else if(t.hiddenPrerequisites&&previewSession?.hosted)
    add(block,"p","helper","Only the project owner can delete this work item.");
  start.addEventListener("input",()=>draw());
  if(live)redrawForm=()=>{if(block.isConnected)draw()};
  return {draw,count:()=>states().length,
    value:()=>({prerequisites:[...links.values()],hiddenPrerequisites:hidden})};
}
