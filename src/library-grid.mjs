// Only the view name is a preference. File content and filters never enter storage.
let libraryView,libraryWork;
function stopLibrary(){
  libraryWork?.abort();
  libraryWork=undefined;
}
function librarySwitch(filters,display){
  const portal=document.body.dataset.libraryPortal==="true";
  const storageKey=portal?"workforce.library.viewer":"workforce.library.editor";
  if(!libraryView){
    const saved=typeof libraryPreference==="function"&&libraryPreference(storageKey);
    libraryView=["list","grid"].includes(saved)?saved:portal?"grid":"list";
  }
  const group=add(filters,"div","librarySwitch");
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Library layout");
  for(const [view,label] of [["list","List view"],["grid","Grid view"]]){
    const control=button(group,"",label,()=>{
      if(libraryView===view)return;
      libraryView=view;
      if(typeof libraryPreference==="function")libraryPreference(storageKey,view);
      update();
      display();
    });
    control.title=label;
    control.dataset.view=view;
    controlIcon(control,view);
  }
  function update(){
    for(const el of group.children)el.setAttribute("aria-pressed",String(el.dataset.view===libraryView));
  }
  update();
}

function libraryFilterToggle(filters,...menus){
  const control=button(filters,"libraryFilterToggle","Filters",()=>{
    const expanded=filters.classList.toggle("showFilters");
    control.setAttribute("aria-expanded",String(expanded));
  });
  control.title="Filters";
  controlIcon(control,"filters");
  control.setAttribute("aria-expanded","false");
  filters.onkeydown=event=>{
    if(event.key==="Escape"&&filters.classList.contains("showFilters")){
      filters.classList.remove("showFilters");
      control.setAttribute("aria-expanded","false");
      control.focus();
    }
  };
  return ()=>{
    const count=menus.filter(menu=>menu?.value).length;
    control.classList.toggle("isFiltered",!!count);
    control.setAttribute("aria-label",count?"Filters, "+count+" active":"Filters");
  };
}

function cardOptions(card,doc,file,lib,open,signal){
  if(!lib&&!file)return;
  const toggle=button(card,"cardOptions","Options for "+doc.title,null);
  controlIcon(toggle,"more");
  const menu=add(card,"div","cardMenu");
  menu.popover="auto";
  toggle.popoverTargetElement=menu;
  menu.ontoggle=()=>{
    if(!menu.matches(":popover-open"))return;
    const box=toggle.getBoundingClientRect();
    const y=box.bottom+menu.offsetHeight>innerHeight?box.top-menu.offsetHeight:box.bottom;
    menu.style.top=Math.max(4,y)+"px";
    menu.style.left=Math.max(4,box.right-menu.offsetWidth)+"px";
    menu.querySelector("button").focus({preventScroll:true});
  };
  function option(label,run){
    return action(menu,label,()=>{
      menu.hidePopover();
      toggle.focus({preventScroll:true});
      run();
    },"cardOption");
  }
  if(file){
    option("Open preview",open);
    const download=option("Download",async()=>{
      download.disabled=true;
      try{await downloadLibraryFile(file,signal)}
      catch{
        if(!signal.aborted)cardUnavailable(card);
      }finally{download.disabled=false}
    });
  }
  if(lib){
    if(editableScheduleTab()){
      toggle.dataset.libraryItem=doc.id;
      option("Assign to tasks",()=>assignDocument(lib,doc)).setAttribute("aria-haspopup","dialog");
    }
    option("Edit",()=>documentForm(!doc.url,doc));
    option("Remove",()=>removeLibraryItem(lib,doc));
    const select=add(add(menu,"label","libraryMove","Move to"),"select");
    select.setAttribute("aria-label","File "+doc.title+" under");
    filingOptions(select,lib,filingValue(doc));
    select.onchange=()=>refileDocument(lib,doc,select.value);
  }
}

function fileMark(parent,kind){
  const icon=add(parent,"span","kindMark",kind);
  icon.setAttribute("aria-hidden","true");
  icon.dataset.kind=kind;
}

function fileTarget(parent,cls,doc,file,open){
  const target=file?button(parent,cls,"Preview "+doc.title,open):add(parent,doc.url?"a":"div",cls);
  if(file)target.setAttribute("aria-haspopup","dialog");
  else if(doc.url){
    target.href=doc.url;
    target.target="_blank";
    target.rel="noopener noreferrer";
    target.setAttribute("aria-label",doc.title+" · "+target.host);
  }
  const detail=[documentKind(doc),doc.section||doc.folder].filter(Boolean).join(" · ");
  target.title=doc.title+" · "+detail;
  target.setAttribute("aria-description",detail);
  return target;
}

// The reviewed portal can open and download files, with no filing or editing controls.
function reviewedFileRows(root,items){
  libraryWork=new AbortController();
  const table=add(root,"table","fileRows");
  table.setAttribute("aria-label","Documents");
  const headings=add(add(table,"thead"),"tr");
  for(const label of ["Name","Type","Location",""]){
    const th=add(headings,"th","",label);
    th.scope="col";
    if(!label)th.setAttribute("aria-label","Actions");
  }
  const body=add(table,"tbody");
  for(const doc of items){
    const row=add(body,"tr");
    const name=add(row,"th");
    name.scope="row";
    const open=()=>previewFile(items,doc);
    const file=libraryFile(doc);
    const link=fileTarget(name,"fileOpen",doc,file,open);
    fileMark(link,file?fileKind(file):doc.url?"Link":"File");
    add(link,"span","rowName",doc.title);
    add(row,"td","",documentKind(doc));
    const folder=add(add(row,"td"),"span","fileLocation");
    controlIcon(folder,"folder");
    add(folder,"span","rowName",doc.section||doc.folder||"Project-wide");
    cardOptions(add(row,"td"),doc,file,null,open,libraryWork.signal);
  }
}

function fileKind(file){
  const extension=file.filename.split(".").pop().toUpperCase();
  return /^[A-Z0-9]{1,6}$/.test(extension)?extension:"File";
}

// Reuse cards during search so typing does not download the same file on every key.
function documentGrid(lib,sources){
  const cards=new Map();
  let visible;
  let grids=[];
  libraryWork=new AbortController();
  const {signal}=libraryWork;
  signal.addEventListener("abort",()=>{
    cards.clear();
    for(const grid of grids)grid.remove();
    grids=[];
  },{once:true});
  const watch=libraryThumbnails(signal);
  function cardFor(doc){
    if(cards.has(doc))return cards.get(doc);
    const file=libraryFile(doc);
    const kind=file?fileKind(file):doc.url?"Link":"File";
    const card=document.createElement("li");
    card.className="documentCard";
    cards.set(doc,card);
    const open=()=>previewFile(visible,doc,cards);
    const target=fileTarget(card,"cardFace",doc,file,open);
    const line=add(target,"span","fileLine");
    if(editing)libraryDocument(line,doc,file);
    else{
      fileMark(line,kind);
      add(line,"span","cardTitle",doc.title);
    }
    const thumb=add(target,"span","cardThumb");
    thumb.setAttribute("aria-hidden","true");
    const fallback=add(thumb,"span","cardFallback",file?kind:target.host||documentKind(doc));
    controlIcon(fallback,doc.url&&!file?"link":"sheet");
    if(editing)libraryCard(card,target,thumb,doc,file,sources);
    cardOptions(card,doc,file,lib,open,signal);
    if(file&&/\.(?:pdf|png|jpe?g)$/i.test(file.filename))watch(thumb,file);
    return card;
  }
  return groups=>{
    visible=groups.flatMap(group=>group.items);
    grids=groups.map(({root,items})=>{
      const grid=add(root,"ul","documentGrid");
      grid.setAttribute("aria-label","Documents");
      grid.append(...items.map(cardFor));
      return grid;
    });
  };
}
