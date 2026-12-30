// The editor and signed-in viewers share the same layout. File access is still resolved by the host.
const smallLibrary=matchMedia("(max-width:380px)");
function libraryPlaceholder(){
  const field=document.querySelector(".libraryFilters input");
  if(field)field.placeholder=smallLibrary.matches?"Search":"Search library";
}
smallLibrary.addEventListener("change",libraryPlaceholder);

function libraryToolbar(actions,filters,writable){
  libraryPlaceholder();
  for(const item of filters.querySelectorAll("[data-view]")){
    add(item,"span","",item.dataset.view==="list"?"List":"Grid");
  }
  actions.parentElement.classList.add("libraryHeading");
  if(!writable)return;
  const trigger=action(filters,"Add",null,"libraryAdd");
  controlIcon(trigger,"plus");
  trigger.title="Add to Library";
  const menu=add(filters,"div","libraryMenu");
  menu.popover="auto";
  trigger.popoverTargetElement=menu;
  libraryActions(menu,filters);
  menu.ontoggle=()=>{
    if(!menu.matches(":popover-open"))return;
    const box=trigger.getBoundingClientRect();
    menu.style.top=Math.max(4,Math.min(innerHeight-menu.offsetHeight-4,box.bottom+5))+"px";
    menu.style.left=Math.max(4,box.right-menu.offsetWidth)+"px";
    menu.firstElementChild.focus({preventScroll:true});
  };
  menu.addEventListener("click",event=>{
    if(!event.target.closest("button"))return;
    menu.hidePopover();
    trigger.focus({preventScroll:true});
  },true);
}

function libraryDocument(target,doc,file){
  const symbol=add(target,"span","librarySymbol");
  const external=!file&&doc.url;
  controlIcon(symbol,external?"link":"sheet");
  const label=add(target,"span","libraryLabel");
  const title=add(label,"span","libraryTitle",doc.title);
  const card=target.classList.contains("fileLine");
  if(card)title.title=doc.title;
  const kind=doc.type||(file?fileKind(file):documentKind(doc));
  const detail=external&&!card?kind+" · "+new URL(doc.url).host+"\u00a0↗":kind;
  add(label,"span","libraryDetail",detail);
  if(file)target.closest("button").title=file.filename;
  if(external)target.closest("a").title=doc.url;
}

function libraryLocation(parent,doc){
  const place=add(parent,"span","libraryPlace");
  if(doc.section||doc.folder){
    const kind=doc.section?"Section":"Folder";
    add(place,"span","placeKind",kind);
    add(place,"span","",doc.section||doc.folder);
  }else place.textContent=wholePlanLabel();
}

function editableScheduleTab(){
  return ["list","gantt","calendar"].find(key=>viewKeys().includes(key)&&tabLevel(key)==="edit");
}
function librarySources(){
  const sources=new Map();
  const allowed=viewKeys();
  const tab=editableScheduleTab()||["list","gantt","calendar"].find(key=>allowed.includes(key));
  if(!tab||!plan.library?.taskLinks)return sources;
  const tasks=new Map(plan.tasks.map(t=>[t.id,t]));
  for(const {taskId,documentId} of plan.library.taskLinks){
    const task=tasks.get(taskId);
    if(!task)continue;
    if(!sources.has(documentId))sources.set(documentId,[]);
    sources.get(documentId).push({task,tab});
  }
  return sources;
}
function libraryTasks(parent,doc,sources){
  const entries=sources.get(doc.id);
  if(!entries)return;
  const links=add(parent,"div","libraryTasks");
  const dated=plan.type==="role";
  const label=task=>dated&&task.start?task.name+" · "+cloudDate(task.start):task.name;
  function open({task,tab}){
    if(dated&&task.start){chosenWeek=monday(task.start);render()}
    selectSection(tab);
    showTask(task);
  }
  // Keep the direct path for a single link. Multiple links share one anchored picker.
  if(entries.length===1){
    const name=label(entries[0].task);
    const single=action(links,"1 task",()=>open(entries[0]),"libraryTask taskCount");
    single.title=name;
    single.setAttribute("aria-label","1 task · "+name);
    return;
  }
  const count=action(links,entries.length+" tasks",null,"taskCount taskPicker");
  count.setAttribute("aria-description","Related tasks for "+doc.title);
  const list=add(links,"div","libraryTaskList");
  list.popover="auto";
  list.setAttribute("role","group");
  list.setAttribute("aria-label","Related tasks for "+doc.title);
  count.popoverTargetElement=list;
  for(const entry of entries){
    const task=entry.task;
    const item=button(list,"libraryTask",label(task),()=>{
      list.hidePopover();
      open(entry);
    });
    item.title=task.group+" · "+rangeLabel(task);
    add(item,"span","",task.name);
    if(dated&&task.start)add(item,"small","",cloudDate(task.start));
  }
  list.onkeydown=event=>{
    if(event.key!=="Escape")return;
    event.preventDefault();
    event.stopPropagation();
    list.hidePopover();
    count.focus({preventScroll:true});
  };
  list.ontoggle=()=>{
    if(!list.matches(":popover-open"))return;
    const box=count.getBoundingClientRect();
    const above=box.bottom+list.scrollHeight+12>innerHeight&&box.top>innerHeight-box.bottom;
    const space=above?box.top:innerHeight-box.bottom;
    list.style.maxHeight=Math.min(340,space-12)+"px";
    list.style.top=(above?box.top-list.offsetHeight-4:box.bottom+4)+"px";
    list.style.left=Math.min(innerWidth-list.offsetWidth-8,Math.max(8,box.right-list.offsetWidth))+"px";
    list.scrollTop=0;
    list.firstElementChild.focus({preventScroll:true});
  };
}

function libraryCard(card,target,thumb,doc,file,sources){
  if(!file&&doc.url){
    thumb.replaceChildren();
    add(thumb,"span","libraryDomain",new URL(doc.url).host+"\u00a0↗");
  }else if(file?.data&&fileKind(file)==="TXT"){
    // Display only text already embedded in the file. Never fetch a link.
    const bytes=Uint8Array.from(atob(file.data.slice(0,512)),c=>c.charCodeAt(0));
    thumb.replaceChildren();
    add(thumb,"span","libraryExcerpt",new TextDecoder().decode(bytes).replace(/\s+/g," ").trim());
  }else if(!file||!/\.(pdf|png|jpe?g)$/i.test(file.filename))thumb.hidden=true;
  const meta=add(card,"div","libraryMeta");
  libraryLocation(meta,doc);
  libraryTasks(meta,doc,sources);
}

// Expansion belongs to the current Library visit. Search and filters always reveal their matches.
function libraryFolderCount(items){
  const links=items.filter(doc=>doc.url&&!doc.filename).length;
  const files=items.length-links;
  return [[files,"file"],[links,"link"]].filter(([count])=>count)
    .map(([n,label])=>n+" "+label+(n===1?"":"s")).join(" · ")||"Empty";
}

function libraryGroups(list,lib,matches,expanded,display){
  if(libraryState.query.trim()||libraryState.folder||libraryState.type||libraryState.linkStatus){
    return matches.length?[{root:list,items:matches}]:[];
  }
  const folders=new Map(lib.folders.map(name=>[name,[]]));
  const loose=[];
  for(const item of matches){
    const bin=!item.section&&folders.get(item.folder);
    (bin||loose).push(item);
  }
  const groups=[];
  for(const [name,items] of folders){
    const index=list.childElementCount;
    const shelf=add(list,"div","libraryFolder");
    const open=expanded.has(name);
    const control=button(shelf,"folderToggle",name,()=>{
      if(open)expanded.delete(name);
      else expanded.add(name);
      display();
      list.children[index].querySelector(".folderToggle").focus({preventScroll:true});
    });
    const count=libraryFolderCount(items);
    control.setAttribute("aria-label",name+" folder, "+count);
    control.setAttribute("aria-expanded",String(open));
    add(control,"span","folderArrow").setAttribute("aria-hidden","true");
    const icon=add(control,"span","folderBadge");
    controlIcon(icon,"folder");
    icon.querySelector("path").setAttribute("d","M3 5h7l2 3h9v11H3zM3 10h18");
    add(control,"span","folderName",name);
    add(control,"span","folderCount",count);
    const root=add(shelf,"div","folderItems");
    root.id="library-folder-"+index;
    root.hidden=!open;
    control.setAttribute("aria-controls",root.id);
    if(!open)continue;
    if(items.length)groups.push({root,items});
    else add(root,"p","","This folder is empty.");
  }
  if(loose.length)groups.push({root:list,items:loose});
  return groups;
}

function libraryRowGroups(groups,lib,sources){
  libraryWork=new AbortController();
  const visible=groups.flatMap(group=>group.items);
  for(const {root,items} of groups)libraryTable(root,items,lib,visible,sources);
}

function libraryTable(root,items,lib,visible,sources){
  const table=add(root,"table","libraryTable");
  table.setAttribute("aria-label","Documents");
  const head=add(add(table,"thead"),"tr");
  const related=items.some(doc=>sources.has(doc.id));
  for(const label of ["Document","Location",...(related?["Related tasks"]:[]),""]){
    const cell=add(head,"th","",label);
    cell.scope="col";
    if(!label)cell.setAttribute("aria-label","Actions");
  }
  const body=add(table,"tbody");
  for(const doc of items){
    const row=add(body,"tr");
    const name=add(row,"th");
    name.scope="row";
    const file=libraryFile(doc);
    const open=()=>previewFile(visible,doc);
    const target=fileTarget(name,"libraryOpen",doc,file,open);
    libraryDocument(target,doc,file);
    libraryLocation(add(row,"td","libraryFiling"),doc);
    if(related)libraryTasks(add(row,"td","libraryRelated"),doc,sources);
    const options=add(row,"td","libraryOptions");
    cardOptions(options,doc,file,lib,open,libraryWork.signal);
  }
}
