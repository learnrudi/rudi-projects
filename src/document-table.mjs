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
const wholePlanLabel=()=>plan.type==="role"?"Operation-wide":plan.type==="campaign"?"Campaign-wide":"Project-wide";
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
    const name=add(row,"th","",doc.title);
    name.scope="row";
    const type=add(row,"td","docType",documentKind(doc));
    if(lib||doc.folder||doc.section){
      const toggle=button(type,"noteToggle docOptions","Options for "+doc.title,()=>{
        toggle.setAttribute("aria-expanded",String(row.classList.toggle("docExpanded")));
      });
      toggle.setAttribute("aria-expanded","false");
    }
    const location=add(row,"td","filing");
    add(location,"span","fieldLabel","Section / folder");
    if(lib){
      const field=add(location,"div","filingChoice");
      const select=add(field,"select");
      select.setAttribute("aria-label","File "+doc.title+" under");
      filingOptions(select,lib,filingValue(doc));
      select.title=(doc.section?"Section · ":doc.folder?"Folder · ":"")+select.selectedOptions[0].textContent;
      add(field,"span","",select.selectedOptions[0].textContent).setAttribute("aria-hidden","true");
      select.onchange=()=>refileDocument(lib,doc,select.value);
    }else location.append(doc.section||doc.folder||(hosted?"—":wholePlanLabel()));
    const cell=add(row,"td");
    const file=libraryFile(doc);
    if(file){
      const open=()=>previewFile(items,doc);
      name.textContent="";
      const title=action(name,doc.title,open,"fileTitle");
      title.tabIndex=-1;
      title.setAttribute("aria-haspopup","dialog");
      const control=action(cell,file.filename,open);
      control.setAttribute("aria-label","Preview "+doc.title);
      control.setAttribute("aria-haspopup","dialog");
    }else if(doc.url){
      const link=add(cell,"a","",doc.url);
      link.href=doc.url;
      link.target="_blank";
      link.rel="noopener noreferrer";
    }else cell.textContent="—";
    const target=cell.firstElementChild;
    if(target){
      const label=target.textContent;
      target.textContent="";
      add(target,"span","docTarget",!file&&doc.url?target.host+"\u00a0↗":label);
      if(!file&&doc.url)target.setAttribute("aria-label",doc.title+" · "+target.host);
      add(target,"span","docName",doc.title);
      target.title=label;
      row.classList.add("hasTarget");
    }
    if(!lib)continue;
    const actions=add(row,"td","docActions");
    action(actions,"Edit",()=>documentForm(!doc.url,doc));
    action(actions,"Remove",()=>removeLibraryItem(lib,doc));
  }
}
function removeLibraryItem(lib,doc){
  const kept=(lib.taskLinks??[]).filter(link=>link.documentId!==doc.id);
  const warning=kept.length!==(lib.taskLinks?.length??0)?" This also removes its task links.":"";
  if(confirm("Remove “"+doc.title+"” from this workspace?"+warning))
    saveLibrary(withTaskLinks({...lib,items:lib.items.filter(i=>i!==doc)},kept));
}
