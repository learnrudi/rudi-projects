// Included only in the hosted editor. Never serialize events into a plan copy.
template.querySelector("body").removeAttribute("data-activity");
if(cloudflareProject&&document.body.dataset.activity==="enabled"&&plan){
  const command=action(more.querySelector(".commands"),"Activity log",openHistory,"");
  command.setAttribute("aria-haspopup","dialog");
  get("workspaceSettings").after(command);
  if(plan.type==="project"&&!(document.body.dataset.clientPortal==="true"&&document.body.dataset.permissions==="owner-only")){
    if(document.body.dataset.clientPortal==="true"){
      const preview=action(more.querySelector(".commands"),"Preview client view",
        ()=>window.open(location.pathname+"/preview","_blank","noopener"),"");
      command.after(preview);
    }else{
      const settings=action(more.querySelector(".commands"),"GitHub repository",openRepository,"");
      settings.setAttribute("aria-haspopup","dialog");
      command.after(settings);
      if(location.hash==="#github")openRepository();
    }
  }
  if(location.hash==="#activity")openHistory();
}

function versionEvent({action,number,restore,automatic,source,proposalId}){
  if(action==="suggest")return "Agent suggested a milestone for V"+number;
  if(action==="decline")return "Declined a milestone suggestion";
  if(action==="approve"||proposalId)return "Approved a milestone for V"+number;
  if(action==="name")return "Named V"+number;
  if(action==="trash")return number?"Moved versions through V"+number+" to Trash":"Recovered versions from Trash";
  if(automatic)return "Saved V"+number+" automatically · "+source;
  return restore?"Restored V"+restore+" as V"+number:"Saved V"+number;
}

function activityItem(root,{saved_at,details,revision}){
  const row=add(root,"div","managerRow");
  if(details.kind==="agent"&&details.event){
    const e=details.event;
    add(row,"strong","",e.source+" · "+e.summary);
    add(row,"span","",e.kind+" · Reported "+new Date(e.occurredAt*1000).toLocaleString());
    if(e.evidence?.length)add(row,"span","",e.evidence.join(" · "));
    add(row,"span","","Received "+new Date(saved_at).toLocaleString());
    return;
  }
  const merge=details.kind==="merge";
  const title=details.kind==="version"?versionEvent(details):
    details.progress?"Codex · "+details.progress.summary:merge?"#"+details.number+" · "+details.title:
    details.kind==="edit"?"Plan saved by "+details.role:
    details.kind==="create"?"Plan saved online":
    details.kind==="connect"?"Connected "+details.repo+" · "+details.branch:
    details.kind==="disconnect"?"Disconnected "+details.repo:"Earlier saved revision";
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
    if(details.retirement){
      const {successor,decisions}=details.retirement;
      if(successor){
        const online=/^w-[a-f0-9]{64}$/.test(successor.slug);
        const target=add(row,"a","","Open successor");
        const original=location.hostname==="workspace.learnrudi.com"?"https://rudi-projects.learnrudi.com":"";
        target.href=(online?"/workspace/plans/":original+"/projects/")+encodeURIComponent(successor.slug);
      }
      if(decisions.length){
        const receipt=add(row,"details","");
        add(receipt,"summary","","Review task handoffs");
        const names=new Map(plan.tasks.map(t=>[t.id,t.name]));
        for(const {id,choice,target} of decisions)
          add(receipt,"p","",(names.get(id)||id)+" · "+choice+(target?" → "+target:""));
      }
    }
  }
  add(row,"span","",new Date(saved_at).toLocaleString()+" · Revision "+revision.slice(0,8));
}

function openHistory(){
  if(previewSession||!cloudflareProject||document.body.dataset.activity!=="enabled")return;
  more.open=false;
  showPanel(plan.name,"Activity log","Saved changes · Private to the owner",palette[0][0]);
  const status=add(content,"div","managerStatus","Loading…");
  status.setAttribute("role","status");
  if(plan.type==="project")action(content,"GitHub settings",openRepository);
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
      const {github,checked,failed,rows,more}=await response.json();
      if(controller.signal.aborted||!list.isConnected)return;
      status.textContent=github?checkMessage(checked,failed):"Saved revisions";
      if(!cursor&&!rows.length)add(list,"p","","No saved changes yet.");
      for(const event of rows)activityItem(list,event);
      if(more){cursor="/"+rows.at(-1).id;older.hidden=false}
    }catch{
      if(!controller.signal.aborted)status.textContent="Activity unavailable. Check sign-in and reopen the log.";
    }
  }
  loadPage();
}

function checkMessage(checked,failed){
  if(failed)return "GitHub check failed "+new Date(failed).toLocaleString()+". Check the feed and any task or link conflicts. RUDI will retry.";
  return checked?"GitHub checked "+new Date(checked).toLocaleString():"Waiting for the first GitHub check";
}

function openRepository(){
  if(previewSession||!cloudflareProject||document.body.dataset.activity!=="enabled"||plan.type!=="project")return;
  more.open=false;
  showPanel(plan.name,"GitHub repository","Automatic updates for this project",palette[0][0]);
  const root=add(content,"div","managerReport");
  const info=add(root,"div");
  const controls=add(root,"div","managerControls");
  const status=add(root,"p","managerStatus","Loading…");
  status.setAttribute("role","status");
  const controller=new AbortController();
  panel.addEventListener("close",()=>controller.abort(),{once:true});

  async function request(input){
    const response=await fetch(location.pathname+"/github",{
      ...(input?sameOriginPost:{redirect:"error",mode:"same-origin"}),cache:"no-store",
      headers:{"Content-Type":"application/json"},body:JSON.stringify(input),
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])
    });
    if(!response.ok)throw response.status;
    return response.json();
  }
  async function run(input,next){
    for(const field of root.querySelectorAll("button,input"))field.disabled=true;
    status.textContent=input?"Working…":"Loading…";
    try{
      const result=await request(input);
      if(!root.isConnected||controller.signal.aborted)return;
      status.textContent="";
      next(result);
    }catch(code){
      status.textContent=code===400?"Enter a GitHub URL or owner/repository.":
        code===422?"Could not verify the public merge feed. Check the repository and run Publish merge feed on GitHub.":
        code===409?"The connection or project changed. Reopen settings to check it.":
        "Could not confirm the connection. Check sign-in and reopen settings.";
    }finally{
      for(const field of root.querySelectorAll("button,input"))field.disabled=false;
    }
  }
  function connected({version,connection}){
    add(info,"strong","",connection.repo+" · "+connection.branch);
    add(info,"p","managerEvidence","New merges become Done tasks and Library links. The timer runs every 15 minutes.");
    status.textContent=checkMessage(connection.checked,connection.failed);
    action(controls,"View activity",openHistory,"saveEdit");
    action(controls,"Disconnect",()=>{
      controls.replaceChildren();
      status.textContent="Stop future imports? All saved tasks, links and activity will stay here.";
      action(controls,"Confirm disconnect",()=>run({action:"disconnect",version},openRepository),"saveEdit");
      action(controls,"Cancel",openRepository);
    });
  }
  function setup({version}){
    const label=add(info,"label","editField","Public GitHub repository");
    const field=add(label,"input");
    field.placeholder="owner/repository";
    field.maxLength=180;
    field.autocomplete="off";
    field.spellcheck=false;
    add(info,"p","managerEvidence","Use an existing public repository with a RUDI merge feed. Only future merges will be imported.");
    const help=add(info,"a","managerEvidence","Set up the GitHub Actions feed");
    help.href="https://github.com/learnrudi/rudi-projects/blob/main/CLOUDFLARE.md#connect-a-project";
    help.target="_blank";
    help.rel="noopener noreferrer";
    const buttons=add(info,"p","managerControls");
    action(buttons,"Check repository",()=>run({action:"check",repo:field.value,version},feed=>{
      info.replaceChildren();
      add(info,"strong","",feed.repo+" · "+feed.branch);
      add(info,"p","managerEvidence","Each new merge adds a Done task and a Library link visible to this project’s members. Later merges can extend the schedule. The activity log stays private to you.");
      action(controls,"Connect repository",()=>run({action:"connect",version,...feed},openRepository),"saveEdit");
      action(controls,"Cancel",openRepository);
    }),"saveEdit");
  }
  run(undefined,state=>state.connection?connected(state):setup(state));
}
