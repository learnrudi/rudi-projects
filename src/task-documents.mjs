function taskDocumentsVisible(){
  const views=viewKeys();
  return views.includes("library")&&views.some(isScheduleTab);
}

function documentLinkFilter(parent,label,choices){
  const field=add(parent,"label","taskDocumentFilter");
  controlIcon(field,"paperclip");
  const menu=timeSelect(field,label,choices);
  menu.title=label;
  return menu;
}

// Both schedule views use the same rows. Count only saved links in this plan.
const taskDocumentCounts=new Map();
let allowFirstDocument=false;
function indexTaskDocuments(){
  taskDocumentCounts.clear();
  const visible=taskDocumentsVisible();
  allowFirstDocument=visible&&tabLevel("library")==="edit"&&!!editableScheduleTab();
  if(!visible)return;
  for(const {taskId} of plan.library?.taskLinks??[]){
    taskDocumentCounts.set(taskId,(taskDocumentCounts.get(taskId)??0)+1);
  }
}

function canAttachHere(){
  return allowFirstDocument&&isScheduleTab(section)&&tabLevel(section)==="edit";
}

function taskDocumentButton(parent,task,count){
  const label=count?"Show "+count+(count===1?" linked document":" linked documents"):"Add documents";
  const clip=button(parent,count?"taskDocCount":"taskDocAttach",label+" for "+task.name,event=>{
    event.stopPropagation();
    if(count)showLinkedDocuments(task);
    else attachFromSchedule(task);
  });
  clip.title=label;
  clip.setAttribute("aria-haspopup","dialog");
  controlIcon(clip,"paperclip");
  if(count)add(clip,"span","",count);
}

function addDocumentsButton(header,open,label="+ Add"){
  const trigger=action(header,label,open,"taskDocAdd");
  trigger.setAttribute("aria-label","Add documents");
  trigger.setAttribute("aria-haspopup","dialog");
}

function checkScheduleDocuments(original){
  if(plan!==original||!canAttachHere()||!taskDocumentsVisible()||tabLevel("library")!=="edit")
    throw Error("The plan or your access changed. Reopen the task’s paperclip and try again.");
}

function focusTaskPaperclip(task){
  if(section==="calendar")return focusCalendarItem(task.id,true);
  const clip=rows.get(task.id)?.row.querySelector(".taskDocCount,.taskDocAttach");
  // A first link or last unlink can filter this row out of the schedule.
  const menu=workFilters.documents;
  if(menu?.value&&!clip?.getClientRects().length){
    (menu.getClientRects().length?menu:get("viewOptions")).focus({preventScroll:true});
    return;
  }
  clip?.focus({preventScroll:true});
  clip?.scrollIntoView({block:"nearest",inline:"nearest"});
}

function showLinkedDocuments(task){
  if(!taskDocumentsVisible())return;
  const dialog=add(document.body,"dialog","linkedDocuments");
  dialog.setAttribute("aria-label","Linked documents for "+task.name);
  dialog.setAttribute("closedby","any");
  dialog.onclose=()=>dialog.remove();
  const head=add(dialog,"div","linkedDocumentsHead");
  add(head,"h2","",task.name);
  const close=button(head,"","Close linked documents",()=>dialog.close());
  close.textContent="×";
  const original=plan,writable=canAttachHere();
  function unlink(doc){
    checkScheduleDocuments(original);
    const library=currentLibrary();
    const remaining=library.taskLinks.filter(link=>link.taskId!==task.id||link.documentId!==doc.id);
    saveLibrary(withTaskLinks(library,remaining));
    dialog.close();
    focusTaskPaperclip(task);
  }
  const docs=taskDocuments(dialog,task,false,writable?unlink:null);
  if(writable)addDocumentsButton(docs.header,()=>attachFromSchedule(task,dialog),"+ Add documents");
  dialog.showModal();
}

function linkedDocumentIds(links,taskId){
  return new Set(links.filter(link=>link.taskId===taskId).map(link=>link.documentId));
}

// The paperclip saves the new relationships in one edit, independent of the task form.
function attachFromSchedule(task,list){
  if(!canAttachHere())return;
  const original=plan,library=currentLibrary(),links=library.taskLinks??[];
  const selected=linkedDocumentIds(links,task.id);
  const picker=pickTaskDocuments(library,selected,(ids,doc)=>{
    checkScheduleDocuments(original);
    const items=doc?[...library.items,doc]:library.items;
    const next=links.concat([...ids].map(documentId=>({taskId:task.id,documentId})));
    // Only persist the selected occurrence when this is a generated weekly task.
    const extra=editableWeek().tasks.slice(plan.tasks.length).filter(item=>item.id===task.id);
    commit(validatePlan({...plan,tasks:plan.tasks.concat(extra),library:withTaskLinks({...library,items},next)}));
    picker.addEventListener("close",()=>{
      list?.close();
      focusTaskPaperclip(task);
    },{once:true});
  },task);
}

// Recognize plain and Markdown web links without fetching or changing the note.
// Prefer the saved Library title when the same destination appears in both places.
function noteLinks(text,seen){
  const found=[];
  const pattern=/(?:^|[\s(<\["'“‘])(?:\[([^\]\n]+)\]\()?(https?:\/\/[^\s<>"“”‘’\x00-\x1f]+)/giu;
  for(const [,title,raw] of text.matchAll(pattern)){
    let url=raw.replace(/[.,;:!?'…]+$/u,"");
    for(const [left,right] of [["(",")"],["[","]"]]){
      let excess=url.split(right).length-url.split(left).length;
      while(excess>0&&url.endsWith(right)){
        url=url.slice(0,-1);
        excess--;
      }
    }
    try{
      validateLink({id:"note",title:"Link",url});
      const address=new URL(url);
      if(seen.has(address.href))continue;
      seen.add(address.href);
      found.push({title:title?.trim()||address.host+(address.pathname==="/"?"":address.pathname),url,type:"From Notes"});
    }catch{ /* Keep malformed and credential-bearing text in Notes only. */ }
  }
  return found;
}

function taskResources(parent,task,notes,writable){
  const area=add(parent,"div","taskResources");
  const links=add(area,"section","taskLinks");
  links.setAttribute("aria-label","Links");
  const heading=add(links,"div","taskDocHeading");
  const title=add(heading,"strong");
  const saved=add(links,"div");
  const detected=add(links,"div","noteLinks");
  function refresh(){
    const seen=new Set([...saved.querySelectorAll("a")].map(a=>a.href));
    detected.replaceChildren();
    for(const doc of noteLinks(notes?.value??task.notes??"",seen)){
      const row=add(detected,"div","taskDocRow");
      libraryDocument(fileTarget(row,"taskDocOpen",doc),doc);
    }
    title.textContent="Links ("+seen.size+")";
    if(!seen.size)add(detected,"div","taskDocHint","No links yet.");
  }
  notes?.addEventListener("input",refresh);
  const documents=taskDocuments(area,task,writable,null,{heading,saved,refresh});
  if(!documents)refresh();
  return documents;
}

// The task form stages edits until Save. The paperclip supplies an immediate unlink action.
function taskDocuments(parent,task,writable,unlinkNow,resources){
  if(!taskDocumentsVisible())return;
  const library=currentLibrary();
  const links=library.taskLinks??[];
  const selected=linkedDocumentIds(links,task.id);
  if(!writable&&!selected.size&&!resources)return;
  const staged=new Map(),uploads=new Map();
  const items=()=>[...library.items,...staged.values()];
  const area=add(parent,"section","taskDocuments");
  area.setAttribute("aria-label","Documents");
  const header=add(area,"div","taskDocHeading");
  const title=add(header,"strong");
  const list=add(area,"div");
  const hint=add(area,"div","taskDocHint");
  hint.setAttribute("role","status");
  if(unlinkNow)add(area,"p","taskDocHint","Unlinked documents stay in the Library.");
  const original=new Set(selected);
  const changed=()=>original.size!==selected.size||[...selected].some(id=>!original.has(id));
  if(writable){
    function stage(ids,doc,file){
      const urls=new Set(items().filter(item=>selected.has(item.id)&&item.url).map(item=>new URL(item.url).href));
      for(const item of doc?[doc]:items().filter(item=>ids.has(item.id))){
        if(!item.url)continue;
        const url=new URL(item.url).href;
        if(urls.has(url))throw Error("That link is already on this task.");
        urls.add(url);
      }
      if(doc)staged.set(doc.id,doc);
      if(file)uploads.set(doc.id,file);
      for(const id of ids)selected.add(id);
      refresh("Save the task to keep your changes.");
    }
    const draft=()=>({...library,items:items()});
    addDocumentsButton(header,()=>pickTaskDocuments(draft(),selected,stage),"+ Add documents");
    const link=action(resources.heading,"Add link",()=>{
      const {dialog,body}=documentPicker("Add link");
      documentForm(false,null,{body,dialog,library:draft(),attach:doc=>stage([doc.id],doc)});
      dialog.showModal();
      body.querySelector("input").focus();
    },"taskDocAdd");
    link.setAttribute("aria-haspopup","dialog");
  }
  function refresh(message){
    if(message){
      parent.dispatchEvent(new Event("input",{bubbles:true}));
    }
    list.replaceChildren();
    resources?.saved.replaceChildren();
    const linked=items().filter(doc=>selected.has(doc.id));
    const previews=linked.filter(doc=>!uploads.has(doc.id));
    const shown=new Set();
    for(const doc of linked){
      const file=libraryFile(doc);
      const external=resources&&doc.url&&!file;
      if(external){
        const url=new URL(doc.url).href;
        if(shown.has(url))continue;
        shown.add(url);
      }
      const row=add(external?resources.saved:list,"div","taskDocRow");
      const target=fileTarget(row,"taskDocOpen",doc,file,()=>previewFile(previews,doc));
      libraryDocument(target,doc,file);
      if(uploads.has(doc.id)){
        target.disabled=true;
        target.querySelector(".libraryDetail").textContent="Available after saving";
      }
      if(!writable&&!unlinkNow)continue;
      const unlink=button(row,"taskDocRemove","Unlink "+doc.title,()=>{
        if(unlinkNow){
          try{unlinkNow(doc)}
          catch(error){hint.textContent=error.message}
          return;
        }
        selected.delete(doc.id);
        const draft=staged.delete(doc.id);
        uploads.delete(doc.id);
        refresh(draft?"Removed from draft.":"Unlinked from this task. The document stays in the Library.");
        (external?resources.heading:header).querySelector("button").focus({preventScroll:true});
      });
      unlink.title="Unlink from task";
      unlink.textContent=unlinkNow?"Unlink":"×";
    }
    resources?.refresh();
    const count=list.childElementCount;
    title.textContent="Documents ("+count+")";
    hint.textContent=message||(count?"":"No documents linked.");
  }
  refresh();
  return {
    header,
    apply(next){
      if(!changed())return next;
      const remaining=links.filter(link=>link.taskId!==task.id);
      for(const documentId of selected)remaining.push({taskId:task.id,documentId});
      const updated=withTaskLinks({...library,items:items()},remaining);
      return validatePlan({...next,library:updated});
    },
    changed,
    pending:()=>uploads.size>0,
    async upload(){
      hint.textContent="Uploading to the private Library…";
      try{
        for(const [id,file] of uploads){
          if(!panel.open||!parent.isConnected)return;
          await sendOnlineFile(file,staged.get(id).digest);
        }
      }finally{
        hint.textContent="Save the task to keep your changes.";
      }
    }
  };
}

function documentPicker(heading){
  const dialog=add(document.body,"dialog","taskDocumentPicker");
  dialog.setAttribute("aria-labelledby","documentPickerTitle");
  dialog.onclose=()=>dialog.remove();
  const title=add(dialog,"h2","",heading);
  title.id="documentPickerTitle";
  const body=add(dialog,"div","taskDocBody");
  return {dialog,title,body};
}

// Both directions use the same searchable list. Filtering never changes the checked IDs.
function chooseLinks({dialog,body},{rows,initial=new Set(),placeholder,empty,saveLabel,save,onChange}){
  const selected=new Set(initial);
  const search=add(body,"input","taskDocSearch");
  search.type="search";
  search.placeholder=placeholder;
  search.setAttribute("aria-label",placeholder);
  const list=add(body,"div","taskDocChoices");
  const hint=add(body,"div","taskDocHint");
  hint.setAttribute("role","status");
  const actions=drawerActions(body,"Cancel",dialog);
  const confirm=action(actions,saveLabel,()=>{
    try{
      save(selected);
      dialog.close();
    }catch(error){
      hint.textContent=error.message;
    }
  },"saveEdit");
  function update(){
    confirm.disabled=selected.size===initial.size&&[...selected].every(id=>initial.has(id));
    if(onChange)onChange(selected,confirm);
    else hint.textContent=selected.size+" selected";
  }
  function results(){
    list.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const {id,name,detail,extra} of rows){
      if(query&&![name,detail,extra].join(" ").toLowerCase().includes(query))continue;
      const label=add(list,"label");
      const check=add(label,"input");
      check.type="checkbox";
      check.checked=selected.has(id);
      check.onchange=()=>{
        if(check.checked)selected.add(id);
        else selected.delete(id);
        update();
      };
      const text=add(label,"span","",name);
      add(text,"span","libraryDetail",detail);
      if(extra)label.title=extra;
    }
    if(!list.childElementCount)add(list,"p","",query?empty.noMatches:empty.none);
  }
  search.oninput=results;
  results();
  update();
  dialog.showModal();
  if(rows.length)search.focus();
}

function pickTaskDocuments(library,selected,attach,quickTask){
  const picker=documentPicker("Add documents");
  const {dialog,title,body}=picker;
  if(quickTask)add(body,"p","taskDocSubject",quickTask.name);
  const create=add(body,"div","taskDocCreate");
  function start(upload){
    title.textContent=upload?"Upload file":"Add link";
    body.replaceChildren();
    if(quickTask)add(body,"p","taskDocSubject",quickTask.name);
    documentForm(upload,null,{body,dialog,library,immediate:!!quickTask,attach:(doc,file)=>attach([doc.id],doc,file)});
    body.querySelector("input").focus();
  }
  action(create,"Upload file",()=>start(true),"secondary");
  action(create,"Add link",()=>start(false),"secondary");
  const rows=library.items.filter(doc=>!selected.has(doc.id)).map(doc=>{
    const place=doc.folder?"Folder · "+doc.folder:doc.section?"Section · "+doc.section:wholePlanLabel();
    return {id:doc.id,name:doc.title,detail:documentKind(doc)+" · "+place,extra:doc.filename||doc.url};
  });
  chooseLinks(picker,{rows,placeholder:"Search the Library",saveLabel:"Link selected",save:attach,
    empty:{noMatches:"No matching documents.",none:library.items.length?
      "All Library items are linked to this task.":"The Library is empty. Upload a file or add a link."},
    onChange(choices,link){
      link.textContent=choices.size?"Link selected ("+choices.size+")":"Link selected";
      link.setAttribute("aria-label",link.textContent);
      for(const control of create.children)control.disabled=!!choices.size;
    }
  });
  return dialog;
}

function assignDocument(library,doc){
  const picker=documentPicker("Assign to tasks");
  add(picker.body,"p","taskDocSubject",doc.title);
  const links=library.taskLinks??[];
  const initial=new Set(links.filter(link=>link.documentId===doc.id).map(link=>link.taskId));
  const tasks=editableWeek().tasks;
  const byId=new Map(tasks.map(task=>[task.id,task]));
  const rows=tasks.map(task=>{
    const parent=byId.get(task.parentId);
    const place=parent?task.group+" › "+parent.name:task.group;
    const detail=[place,task.assignee,rangeLabel(task)].filter(Boolean).join(" · ");
    return {id:task.id,name:task.name,detail,extra:task.start};
  });
  rows.sort((a,b)=>Number(initial.has(b.id))-Number(initial.has(a.id)));
  chooseLinks(picker,{rows,initial,placeholder:"Search tasks",saveLabel:"Save changes",
    empty:{noMatches:"No matching tasks.",none:"Create a task in this initiative to link it here."},
    save(selected){
      if(plan.library!==library||tabLevel("library")!=="edit"||!editableScheduleTab())
        throw Error("This Library has changed. Reopen the document and try again.");
      const next=links.filter(link=>link.documentId!==doc.id||selected.has(link.taskId));
      for(const taskId of selected)if(!initial.has(taskId))next.push({taskId,documentId:doc.id});
      // Only materialize a generated weekly occurrence if it was selected.
      const extra=tasks.slice(plan.tasks.length).filter(task=>selected.has(task.id));
      commit(validatePlan({...plan,tasks:plan.tasks.concat(extra),library:withTaskLinks(library,next)}));
      picker.dialog.addEventListener("close",()=>{
        const records=get("records");
        const toggle=records.querySelector('[data-library-item="'+doc.id+'"]');
        // The updated document may no longer match the current task filter.
        const menu=records.querySelector(".taskDocumentFilter select");
        const target=toggle||(menu?.getClientRects().length?menu:records.querySelector(".libraryFilterToggle"));
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:"nearest"});
      },{once:true});
    }
  });
}
