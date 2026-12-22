// Included only in hosted editors. Profile links and tab choices are separate owner actions.
if(cloudflareProject&&plan&&document.body.dataset.projectRole==="owner"&&document.body.dataset.permissions){
  const ownerOnly=document.body.dataset.permissions==="owner-only";
  const endpoint=location.pathname+"/permissions";
  const options={redirect:"error",mode:"same-origin",cache:"no-store"};
  const title=key=>get((key==="tasks"?"list":key)+"Tab").textContent;
  const names=tabs=>tabs.length?tabs.map(title).join(", "):"All tabs hidden";
  let roster,requestId=0;
  const matches=person=>roster?.viewers.filter(row=>row.member===person.name)??[];
  viewerPermissions=openPermissions;
  viewerPermissions.summary=person=>{
    if(ownerOnly)return "Owner only";
    if(!roster)return "Check permissions";
    const linked=matches(person);
    if(!linked.length)return "No linked sign-in";
    if(linked.length>1)return linked.length+" sign-ins";
    const tabs=linked[0].tabs;
    const count=tabs.length>1?tabs.length+" of "+roster.allowed.length+" tabs":names(tabs);
    return linked[0].email+"\n"+(linked[0].pending?"Pending · ":"")+count;
  };
  function refreshLabels(){
    for(const row of get("team").querySelectorAll(".member")){
      const field=row.querySelector(".memberAccess .fieldValue");
      if(field&&row.dataset.type==="human")field.textContent=viewerPermissions.summary({name:row.dataset.name});
    }
  }
  async function readRoster(){
    const id=++requestId;
    await pending;
    if(failed||unsaved)throw Error("Check the saved plan");
    const res=await fetch(endpoint,options);
    if(!res.ok)throw Error("Access unavailable");
    const data=await res.json();
    if(data.projectRevision!==revision||id!==requestId)throw Error("Stale roster");
    roster=data;
    refreshLabels();
    return data;
  }
  viewerPermissions.refresh=()=>{
    roster=null;
    refreshLabels();
    if(!ownerOnly)readRoster().catch(()=>{});
  };
  drawTeam();
  if(location.hash==="#permissions")openPermissions();
  else if(!ownerOnly)readRoster().catch(()=>{});
  async function openPermissions(person){
    showPanel("Team permissions",person?.name??"Manage access",plan.name+" · New tabs start owner-only. Changes apply only to the selected sign-in on this plan.",palette[0][0]);
    if(ownerOnly){
      add(content,"p","helper","This original project is owner-only. Use Save online to make a separate plan where you can invite teammates and choose their tabs.");
      return;
    }
    const root=add(content,"div","editor permissionsEditor");
    const status=add(root,"div","editInfo","Loading approved sign-ins…");
    status.setAttribute("role","status");
    const active=()=>root.isConnected&&panel.open;
    try{
      const data=await readRoster();
      if(!active())return;
      const ctx={person,root,status,active,...data};
      showSignins(ctx);
    }catch{
      if(active())status.textContent="Couldn’t load current access. Reload the project and try again.";
    }
  }
  function showSignins(ctx){
    const {person,root,status,viewers,owner}=ctx;
    root.replaceChildren(status);
    panel.scrollTop=0;
    status.textContent="";
    if(person){
      const linked=viewers.find(row=>row.member===person.name);
      if(linked)return editTabs(ctx,linked);
      return chooseLink(ctx);
    }
    const saved=add(root,"div","accessSummary");
    add(saved,"b","","Current access · "+viewers.length+" sign-ins");
    add(saved,"div","",owner+" · Owner · Full access");
    for(const row of viewers){
      const line=add(saved,"div","accessRow");
      const label=add(line,"span");
      add(label,"b","",row.email);
      add(label,"small","",(row.pending?"Pending · ":"")+(row.member||"No linked profile"));
      add(label,"small","",names(row.tabs));
      action(line,"Select",()=>editTabs(ctx,row)).setAttribute("aria-label","Select "+row.email);
    }
    if(!viewers.length){
      status.textContent=onlinePlan?"Invite a teammate, then choose their tabs before sharing the link.":"No approved teammates yet.";
      if(onlinePlan)action(root,"Invite team",inviteTeam);
    }
  }
  function chooseLink(ctx){
    const {root,status,person,viewers}=ctx;
    const free=viewers.filter(row=>!row.member);
    status.textContent=free.length?"No sign-in linked. Check the email before linking it to "+person.name+".":
      "No unlinked sign-ins available. Each email can belong to only one profile on this project.";
    if(!free.length){
      if(onlinePlan)action(root,"Invite team",inviteTeam);
      return;
    }
    const wrap=add(root,"label","editField wide");
    add(wrap,"span","","Unlinked sign-in email");
    const email=add(wrap,"select");
    email.setAttribute("aria-label","Unlinked sign-in email");
    add(email,"option","","Choose an email").value="";
    for(const row of free)add(email,"option","",row.email).value=row.id;
    const footer=add(root,"div","editActions");
    action(footer,"Cancel",()=>panel.close(),"cancel");
    const link=action(footer,"Link sign-in",()=>{
      const row=free.find(item=>String(item.id)===email.value);
      if(row)confirmLink(ctx,row);
    },"saveEdit");
    link.disabled=true;
    email.onchange=()=>{link.disabled=!email.value};
  }
  function confirmLink(ctx,viewer){
    const {root,status,person,projectRevision}=ctx;
    const unlink=!!viewer.member;
    const member=viewer.member??person.name;
    root.replaceChildren(status);
    panel.scrollTop=0;
    const summary=add(root,"div","accessSummary");
    add(summary,"b","",unlink?"Unlink "+member+" from this sign-in?":"Link "+member+" to this sign-in?");
    add(summary,"div","",viewer.email);
    add(summary,"div","","Access stays the same · "+names(viewer.tabs));
    status.textContent="Only the profile link changes. This email keeps its existing permissions.";
    const footer=add(root,"div","editActions");
    action(footer,"Go back",()=>showSignins(ctx),"cancel");
    action(footer,unlink?"Confirm unlink":"Confirm link",async()=>{
      const {email,id,linkId}=viewer;
      const current=await persist(ctx,{id,email,member,linkId,projectRevision,action:unlink?"unlink":"link"});
      if(!current)return;
      showSignins(ctx);
      status.textContent=unlink?"Unlinked "+email+". Access unchanged.":"Linked "+email+". Access unchanged.";
    },"saveEdit");
  }
  async function persist(ctx,body){
    const {root,status,active,person}=ctx;
    if(!active())return;
    for(const el of root.querySelectorAll("select,button"))el.disabled=true;
    status.textContent="Saving…";
    try{
      const result=await fetch(endpoint,{...options,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!result.ok)throw Error("Save failed");
      const data=await readRoster();
      if(!active())return;
      const current=data.viewers.find(row=>row.email===body.email);
      if(!current||current.member!==(body.action==="unlink"?null:body.member))throw Error("Check link");
      if(!body.action&&(current.revision!==body.revision+1||current.linkId!==body.linkId||
         JSON.stringify(current.tabs)!==JSON.stringify(body.tabs)))throw Error("Check tabs");
      Object.assign(ctx,data);
      return current;
    }catch{
      if(!active())return;
      status.textContent="Couldn’t confirm the save. Check current access before trying again.";
      action(root,"Check current access",()=>openPermissions(person));
    }
  }
  function editTabs(ctx,viewer,complete=false){
    const {root,status,person,allowed,projectRevision}=ctx;
    root.replaceChildren();
    panel.scrollTop=0;
    const saved=add(root,"div","accessSummary");
    add(saved,"b","",viewer.email);
    const role=viewer.role==="contributor"?"Contributor":"View only";
    add(saved,"div","",(viewer.member||"No linked profile")+" · "+role+(viewer.pending?" · Pending":""));
    add(saved,"strong","","Saved access · "+viewer.tabs.length+" of "+allowed.length+" tabs");
    add(saved,"div","",names(viewer.tabs));
    const controls=add(root,"div","accessPreviews");
    const preview=action(controls,"Preview saved tabs",()=>openPreview());
    const draft=action(controls,"Preview changes",()=>openPreview(selection()));
    const grid=add(root,"div","accessGrid");
    const menus=new Map();
    for(const key of allowed){
      const label=title(key);
      const row=add(grid,"label","accessRow");
      add(row,"span","",label);
      const select=add(row,"select");
      select.setAttribute("aria-label",label);
      add(select,"option","","Hidden").value="hidden";
      const edit=viewer.role==="contributor"&&["tasks","gantt"].includes(key);
      add(select,"option","",edit?"Can edit":"View only").value="view";
      select.value=viewer.tabs.includes(key)?"view":"hidden";
      menus.set(key,select);
    }
    const unlink=viewer.member?action(root,"Unlink sign-in",()=>confirmLink(ctx,viewer)):null;
    const footer=add(root,"div","editActions");
    footer.append(status);
    const cancel=action(footer,person?"Cancel":"All sign-ins",()=>person?panel.close():showSignins(ctx),"cancel");
    const done=action(footer,"Done",()=>panel.close(),"cancel");
    const save=action(footer,"Save permissions",submit,"saveEdit");
    const back=action(footer,"Go back",update,"cancel");
    const confirm=action(footer,"Confirm hide all",()=>saveTabs(true),"saveEdit");
    const selection=()=>allowed.filter(key=>menus.get(key).value!=="hidden");
    function openPreview(tabs){
      const suffix=tabs?"/draft/"+allowed.map(key=>Number(tabs.includes(key))).join(""):"";
      window.open(location.pathname+"/preview/"+viewer.id+suffix,"_blank","noopener");
    }
    function update(){
      const tabs=selection();
      const same=allowed.every(key=>viewer.tabs.includes(key)===tabs.includes(key));
      draft.hidden=same;
      if(unlink)unlink.hidden=!same;
      save.disabled=same;
      save.hidden=cancel.hidden=false;
      done.hidden=back.hidden=confirm.hidden=true;
      const shared=allowed.includes("pipeline")?" Gantt and Tasks share a schedule. Pipeline and Prospects share records.":" Gantt and Tasks share a schedule.";
      status.textContent=(same?"Current · ":"Unsaved · ")+viewer.email+(same?"":" · "+names(tabs)+shared);
    }
    function submit(){
      if(save.disabled)return;
      if(selection().length)return saveTabs(false);
      status.textContent="Hide every tab for "+viewer.email+"? They won’t be able to open this plan or its files. You can restore tabs here.";
      save.hidden=cancel.hidden=true;
      back.hidden=confirm.hidden=false;
      back.focus();
    }
    async function saveTabs(confirmHideAll){
      if(save.disabled||(!selection().length&&!confirmHideAll))return;
      const {id,email,member,linkId,revision}=viewer;
      const current=await persist(ctx,{id,email,member,linkId,revision,projectRevision,tabs:selection(),confirmHideAll});
      if(current)editTabs(ctx,current,true);
    }
    tabVisibilityControls(grid,update);
    grid.addEventListener("change",update);
    update();
    if(complete){
      done.hidden=false;
      cancel.hidden=!!person;
      status.textContent="Saved for "+viewer.email+" · "+names(viewer.tabs)+". Takes effect on refresh.";
      preview.focus({preventScroll:true});
    }
  }
}
