let activeSchedule=null;
function placeSchedule(parts,t){
  const {bar,when}=parts;
  const [raw,length]=t.start&&t.end?span(t.start,t.end):[0,0];
  const left=Math.max(0,raw),right=Math.min(days,raw+length);
  const visible=right>left;
  bar.hidden=!visible;
  bar.style.left=percent(right===days?days:left);
  bar.classList.toggle("atStart",left===0);
  bar.classList.toggle("atEnd",right===days);
  bar.style.width=percent(Math.max(0,right-left));
  bar.classList.toggle("cutStart",raw<0);
  bar.classList.toggle("cutEnd",raw+length>days);
  when.textContent=cloudRange(t);
  const before=visible&&left>days-right;
  const inside=visible&&right-left>days*.55;
  when.classList.toggle("inside",inside);
  when.style.left=inside?percent((left+right)/2):before?"":visible?"calc("+percent(right)+" + 10px)":"8px";
  when.style.right=before&&!inside?"calc("+percent(days-left)+" + 10px)":"";
  if(!visible&&length)when.textContent=(raw<0?"‹ ":"")+when.textContent+(raw>=days?" ›":"");
}
function cancelSchedule(){
  if(activeSchedule)activeSchedule.finish(false);
}
document.addEventListener("keydown",e=>{if(e.key==="Escape")cancelSchedule()});
window.addEventListener("blur",cancelSchedule);
async function saveSchedule(t,changes){
  const token=++serial;
  const schedule=get("schedule").closest(".page");
  schedule.inert=true;
  get("storageNote").textContent="Saving dates…";
  try{
    const result=await service({action:"task.update",id:t.id,via:"gantt",
      taskRevision:t.taskRevision,policyRevision:current.policyRevision,changes});
    if(!current||token!==serial)return;
    if(!result?.saved)throw Error("Unavailable");
    displayWorkspace(result.workspace);
    get("storageNote").textContent="Dates saved.";
  }catch{if(token===serial)blockView()}
  finally{schedule.inert=false}
}
function cloudBar(parts,t){
  placeSchedule(parts,t);
  const {row,lane,bar}=parts;
  if(!t.start||!t.end||!Number.isSafeInteger(t.taskRevision)||current.tabs.gantt!=="edit"||
    !Array.isArray(t.schedule)||!t.schedule.length)return;
  const movable=t.schedule.includes("start")&&t.schedule.includes("due");
  bar.classList.toggle("movable",movable);
  if(movable)bar.title="Drag to move · Pull either edge to resize";
  for(const field of t.schedule){
    const grip=add(bar,"i","grip");
    grip.dataset.edge=field==="due"?"end":"start";
    grip.title=field==="due"?"Drag to change finish":"Drag to change start";
  }
  let suppress=false;
  row.addEventListener("pointerdown",()=>{suppress=false},true);
  row.addEventListener("click",event=>{
    if(suppress&&event.detail)event.stopImmediatePropagation();
    suppress=false;
  },true);
  bar.addEventListener("pointerdown",event=>{
    if(!event.isPrimary||event.button!==0||activeSchedule||panel.open||section!=="gantt")return;
    const mode=event.target.dataset.edge??"move";
    if(mode==="move"&&!movable)return;
    const unit=lane.getBoundingClientRect().width/days;
    if(!(unit>0))return;
    const id=event.pointerId,x=event.clientX,scroll=get("chart").scrollLeft;
    bar.setPointerCapture(id);
    row.focus({preventScroll:true});
    let changes=null;
    function preview(e){
      if(e.pointerId!==id)return;
      const delta=e.clientX-x+get("chart").scrollLeft-scroll;
      if(!suppress&&Math.abs(delta)<3)return;
      suppress=true;
      row.classList.add("dragging");
      changes=dateShift(t,mode,Math.round(delta/unit));
      const draft={...t,start:changes.start??t.start,end:changes.due??t.end};
      placeSchedule(parts,draft);
      get("storageNote").textContent=cloudRange(draft);
    }
    function finish(commit){
      activeSchedule=null;
      bar.onpointermove=bar.onpointerup=bar.onpointercancel=bar.onlostpointercapture=null;
      if(bar.hasPointerCapture(id))bar.releasePointerCapture(id);
      row.classList.remove("dragging");
      placeSchedule(parts,t);
      if(!suppress)return;
      get("storageNote").textContent=current.label;
      if(commit&&changes&&((changes.start??t.start)!==t.start||(changes.due??t.end)!==t.end))
        saveSchedule(t,changes);
    }
    activeSchedule={finish};
    bar.onpointermove=preview;
    bar.onpointerup=e=>{if(e.pointerId===id){preview(e);finish(true)}};
    bar.onlostpointercapture=bar.onpointercancel=e=>{if(e.pointerId===id)finish(false)};
  });
}
