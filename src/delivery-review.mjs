// A deliverable can point at a Library link already used by several tasks.
// Follow only exact addresses. Never guess a relationship from a title or owner.
function outputAddress(url){
  if(!url)return "";
  try{
    validateLink({id:"output",title:"Output",url});
    return new URL(url).href;
  }catch{return ""}
}
function deliveryEvidence(parent,item){
  const url=outputAddress(item.link);
  if(!url)return;
  const area=add(parent,"section","deliveryEvidence");
  const docs=viewKeys().includes("library")?currentLibrary().items:[];
  const links=docs.filter(doc=>outputAddress(doc.url)===url);
  namedLink(area,links[0]?.title||"Open output",url);
  const tab=scheduleTab();
  if(!tab)return;
  const linked=new Set(links.map(doc=>doc.id));
  const related=new Set();
  if(linked.size)for(const pair of currentLibrary().taskLinks??[]){
    if(linked.has(pair.documentId))related.add(pair.taskId);
  }
  const seen=new Set();
  for(const task of scopedPlan.tasks){
    if(!related.has(task.id)&&!noteLinks(task.notes??"",new Set()).some(link=>outputAddress(link.url)===url))continue;
    if(!seen.size)add(area,"h3","","Related tasks");
    action(area,task.name,()=>{
      if(!leaveTask()||!viewKeys().includes(tab))return;
      selectSection(tab);
      showTask(task);
    },"textAction");
    seen.add(task.id);
  }
  if(!seen.size||!taskDocumentsVisible())return;
  const ids=new Set(currentLibrary().taskLinks?.filter(link=>seen.has(link.taskId)).map(link=>link.documentId));
  const files=docs.filter(doc=>ids.has(doc.id)&&libraryFile(doc));
  for(const doc of files)action(area,"Preview "+doc.title,()=>previewFile(files,doc),"textAction");
}
function reviewDelivery(item){
  if(tabLevel("deliverables")==="edit")return recordForm("deliverable",item);
  showPanel(plan.name,item.name,[item.owner,item.due&&shortDate(item.due),item.status].filter(Boolean).join(" · "),palette[0][0]);
  deliveryEvidence(content,item);
  for(const key of ["criteria","notes"])if(item[key]){
    add(content,"h3","",fieldNames[key]);
    add(content,"p","reviewText",item[key]);
  }
}
function outputChoice(form,input){
  if(!viewKeys().includes("library"))return;
  const options=currentLibrary().items.filter(doc=>outputAddress(doc.url));
  if(!options.length)return;
  const picker=add(form,"select","deliveryChoice");
  picker.setAttribute("aria-label","Use a Library link");
  add(picker,"option","","Use a Library link…").value="";
  for(const doc of options)add(picker,"option","",doc.title).value=doc.url;
  picker.onchange=()=>{
    if(picker.value)input.value=picker.value;
    picker.value="";
    input.focus();
  };
  input.parentElement.after(picker);
}
function dueMatch(item,choice){
  if(!choice)return true;
  if(choice==="No date")return !item.due;
  if(!item.due||item.status==="Accepted")return false;
  if(choice==="Overdue")return item.due<todayISO;
  if(choice==="Today")return item.due===todayISO;
  return item.due>=todayISO&&item.due<=addDays(todayISO,6);
}
