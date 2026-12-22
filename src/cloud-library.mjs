function drawLibrary(root,top){
  const lib=currentLibrary();
  if(!lib.folders.includes(libraryState.folder))libraryState.folder="";
  if(editing)libraryActions(top);
  const filters=add(root,"div","libraryActions");
  const search=add(filters,"input");
  search.type="search";
  search.placeholder="Search library";
  search.setAttribute("aria-label",search.placeholder);
  search.value=libraryState.query;
  const folder=add(filters,"select");
  folder.setAttribute("aria-label","Filter by folder");
  add(folder,"option","","All folders").value="";
  for(const f of lib.folders)add(folder,"option","",f).value=f;
  folder.value=libraryState.folder;
  folder.hidden=!lib.folders.length;
  const list=add(root,"div","libraryList");
  function display(){
    libraryState.folder=folder.value;
    libraryState.query=search.value;
    const query=search.value.trim().toLowerCase();
    list.replaceChildren();
    for(const doc of lib.items){
      if(folder.value&&folder.value!==doc.folder)continue;
      if(![doc.title,doc.filename,doc.folder,doc.url].join(" ").toLowerCase().includes(query))continue;
      const row=add(list,"div","docRow");
      const line=add(row,"div");
      if(doc.url){
        const link=add(line,"a","",doc.title);
        link.href=doc.url;
        link.target="_blank";
        link.rel="noopener noreferrer";
      }else action(line,doc.title,()=>downloadFile(doc)).setAttribute("aria-label","Download "+doc.title);
      add(line,"small","",(doc.folder||"Unfiled")+" · "+(doc.url?new URL(doc.url).hostname:doc.filename));
      if(!editing)continue;
      action(row,"Edit",()=>documentForm(!doc.url,doc));
      action(row,"Remove",()=>{
        if(confirm("Remove “"+doc.title+"” from this workspace?"))
          saveLibrary({...lib,items:lib.items.filter(i=>i!==doc)});
      });
    }
    if(!list.children.length)add(list,"p","",lib.items.length?"No matching documents.":editing?"Upload a file or link a document to get started.":"No shared documents.");
  }
  search.oninput=folder.onchange=display;
  display();
}
