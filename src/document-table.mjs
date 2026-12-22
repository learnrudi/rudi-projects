function documentKind(doc){
  if(doc.type)return doc.type;
  const path=doc.url?new URL(doc.url).pathname:doc.filename||doc.title;
  const suffix=path.match(/\.([a-z0-9]{1,6})$/i);
  if(suffix)return suffix[1].toUpperCase();
  if(!doc.url||path.startsWith("/document/"))return "Document";
  if(path.startsWith("/presentation/"))return "Presentation";
  if(path.startsWith("/spreadsheets/"))return "Spreadsheet";
  return "Website";
}
// Keep folder and section identities distinct even if their names coincide.
function filingValue(doc){
  return doc.section?"s:"+doc.section:doc.folder?"f:"+doc.folder:"project";
}
const wholePlanLabel=()=>plan.type==="role"?"Role-wide":plan.type==="campaign"?"Campaign-wide":"Project-wide";
function filingOptions(menu,library,selected,filter=false){
  if(filter)add(menu,"option","","All locations").value="";
  add(menu,"option","",wholePlanLabel()).value="project";
  const sections=editing?sectionNames(plan):[...new Set(library.items.map(doc=>doc.section).filter(Boolean))];
  for(const [label,prefix,names] of [["Sections","s:",sections],["Folders","f:",library.folders]]){
    if(!names.length)continue;
    const group=add(menu,"optgroup");
    group.label=label;
    for(const name of names)add(group,"option","",name).value=prefix+name;
  }
  menu.value=selected;
  if(menu.selectedIndex===-1)menu.selectedIndex=0;
}
function documentTable(root,items,lib){
  const table=add(root,"table","documentTable");
  table.setAttribute("aria-label","Documents");
  const head=add(add(table,"thead"),"tr");
  for(const name of ["Name","Type","Section / folder","Link",...(lib?["Actions"]:[])])add(head,"th","",name).scope="col";
  const body=add(table,"tbody");
  for(const doc of items){
    const row=add(body,"tr");
    add(row,"th","",doc.title).scope="row";
    add(row,"td","",documentKind(doc));
    const location=add(row,"td","filing");
    if(lib){
      const select=add(location,"select");
      select.setAttribute("aria-label","File "+doc.title+" under");
      filingOptions(select,lib,filingValue(doc));
      select.title=(doc.section?"Section · ":doc.folder?"Folder · ":"")+select.selectedOptions[0].textContent;
      select.onchange=()=>refileDocument(lib,doc,select.value);
    }else location.textContent=doc.section||doc.folder||wholePlanLabel();
    const cell=add(row,"td");
    if(doc.url){
      const link=add(cell,"a","",doc.url);
      link.href=doc.url;
      link.target="_blank";
      link.rel="noopener noreferrer";
      link.title=doc.url;
    }else if(doc.filename){
      const download=action(cell,doc.filename,()=>downloadFile(doc));
      download.title=doc.filename;
      download.setAttribute("aria-label","Download "+doc.title);
    }else cell.textContent="—";
    if(!lib)continue;
    const actions=add(row,"td");
    action(actions,"Edit",()=>documentForm(!doc.url,doc));
    action(actions,"Remove",()=>{
      if(confirm("Remove “"+doc.title+"” from this workspace?"))
        saveLibrary({...lib,items:lib.items.filter(i=>i!==doc)});
    });
  }
}

function drawLibrary(root,top,lib=currentLibrary()){
  if(editing)libraryActions(top);
  const filters=add(root,"div","libraryActions libraryFilters");
  const search=add(filters,"input");
  search.type="search";
  search.placeholder="Search library";
  search.setAttribute("aria-label",search.placeholder);
  search.value=libraryState.query;
  const folder=add(filters,"select");
  folder.setAttribute("aria-label","Filter by folder or section");
  filingOptions(folder,lib,libraryState.folder,true);
  const types=[...new Set(lib.items.map(documentKind))].sort();
  const kind=add(filters,"select");
  kind.setAttribute("aria-label","Filter by document type");
  add(kind,"option","","All types").value="";
  for(const type of types)add(kind,"option","",type).value=type;
  if(types.includes(libraryState.type))kind.value=libraryState.type;
  const list=add(root,"div","libraryList");
  function display(){
    libraryState.folder=folder.value;
    libraryState.type=kind.value;
    libraryState.query=search.value;
    const query=search.value.trim().toLowerCase();
    list.replaceChildren();
    const matches=lib.items.filter(doc=>(!folder.value||folder.value===filingValue(doc))&&
      (!kind.value||kind.value===documentKind(doc))&&
      [doc.title,documentKind(doc),doc.filename,doc.section,doc.folder,doc.url].join(" ").toLowerCase().includes(query));
    if(matches.length)documentTable(list,matches,editing?lib:null);
    if(!list.children.length)add(list,"p","",lib.items.length?"No matching documents.":editing?"Upload a file or link a document to get started.":"No shared documents.");
  }
  search.oninput=folder.onchange=kind.onchange=display;
  display();
}
