// Included only in the hosted editor. Never serialize events into a plan copy.
template.querySelector("body").removeAttribute("data-activity");
if(cloudflareProject&&document.body.dataset.activity==="enabled"&&plan){
  const command=action(more.querySelector(".commands"),"Activity log",openHistory,"");
  command.setAttribute("aria-haspopup","dialog");
  get("workspaceSettings").after(command);
  if(location.hash==="#activity")openHistory();
}

function activityItem(root,{saved_at,details,revision}){
  const row=add(root,"div","managerRow");
  const merge=details.kind==="merge";
  const title=merge?"#"+details.number+" · "+details.title:
    details.kind==="edit"?"Plan saved by "+details.role:"Earlier saved revision";
  const item=add(row,merge?"a":"strong","",title);
  if(merge){
    item.href=details.url;
    item.target="_blank";
    item.rel="noopener noreferrer";
    add(row,"span","",details.repo+" · "+details.branch+" · "+details.commit.slice(0,8)+
      " · Merged "+new Date(details.merged).toLocaleString());
  }else if(details.kind==="edit"){
    if(details.source&&details.taskId)add(row,"span","",[details.source,details.taskId,details.eventId].filter(Boolean).join(" · "));
    if(details.fields.length)add(row,"span","",details.fields.join(", "));
    for(const change of details.changes)add(row,"span","",change);
  }
  add(row,"span","",new Date(saved_at).toLocaleString()+" · Revision "+revision.slice(0,8));
}

function openHistory(){
  if(previewSession||!cloudflareProject||document.body.dataset.activity!=="enabled")return;
  more.open=false;
  showPanel(plan.name,"Activity log","Saved changes · Private to the owner",palette[0][0]);
  const status=add(content,"div","managerStatus","Loading…");
  status.setAttribute("role","status");
  const list=add(content,"div","managerReport");
  const older=action(content,"Show earlier activity",loadPage);
  const controller=new AbortController();
  panel.addEventListener("close",()=>controller.abort(),{once:true});
  let cursor="";
  async function loadPage(){
    older.hidden=true;
    try{
      const response=await fetch(location.pathname+"/activity"+cursor,{redirect:"error",cache:"no-store",
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
      if(!response.ok)throw Error("History unavailable");
      const {github,checked,rows,more}=await response.json();
      if(controller.signal.aborted||!list.isConnected)return;
      status.textContent=!github?"Saved revisions":checked?"GitHub checked "+new Date(checked).toLocaleString():"Waiting for the first GitHub check";
      if(!cursor&&!rows.length)add(list,"p","","No saved changes yet.");
      for(const event of rows)activityItem(list,event);
      if(more){cursor="/"+rows.at(-1).id;older.hidden=false}
    }catch{
      if(!controller.signal.aborted)status.textContent="Activity unavailable. Check sign-in and reopen the log.";
    }
  }
  loadPage();
}
