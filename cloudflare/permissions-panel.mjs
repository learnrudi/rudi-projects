// Included only in hosted editors. A profile name is a convenience, never a credential.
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
    if(linked[0].pending)return "Pending invitation";
    return tabs.length>1?tabs.length+" of "+roster.allowed.length+" tabs":names(tabs);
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
      if(!data.viewers.length){
        status.textContent=onlinePlan?"Invite a viewer or contributor, then set their tabs before sharing the link. Owners keep full access.":
          "No approved teammates yet. Owners keep full access.";
        if(onlinePlan)action(root,"Invite team",inviteTeam);
        return;
      }
      buildPermissions({person,root,status,active,...data});
    }catch{
      if(active())status.textContent="Couldn’t load current access. Reload the project and try again.";
    }
  }
  function buildPermissions({person,root,status,active,viewers,allowed,projectRevision}){
    const wrap=add(root,"label","editField wide");
    add(wrap,"span","","Approved sign-in email");
    const email=add(wrap,"select");
    email.setAttribute("aria-label","Approved sign-in email");
    add(email,"option","","Choose a sign-in").value="";
    for(const row of viewers)add(email,"option","",row.email).value=row.id;
    const linked=person?matches(person):[];
    if(linked.length===1)email.value=String(linked[0].id);
    const saved=add(root,"div","accessSummary");
    const controls=add(root,"div","accessPreviews");
    const preview=action(controls,"Preview saved tabs",()=>openPreview());
    const draft=action(controls,"Preview changes",()=>openPreview(selection()));
    const grid=add(root,"div","accessGrid");
    const footer=add(root,"div","editActions");
    footer.append(status);
    const cancel=action(footer,"Cancel",()=>panel.close(),"cancel");
    const done=action(footer,"Done",()=>panel.close(),"cancel");
    const save=action(footer,"Save permissions",submit,"saveEdit");
    const back=action(footer,"Go back",update,"cancel");
    const confirm=action(footer,"Confirm hide all",()=>persist(true),"saveEdit");
    let viewer,menus;
    const selection=()=>allowed.filter(key=>menus.get(key).value!=="hidden");
    function openPreview(tabs){
      const suffix=tabs?"/draft/"+allowed.map(key=>Number(tabs.includes(key))).join(""):"";
      window.open(location.pathname+"/preview/"+viewer.id+suffix,"_blank","noopener");
    }
    function populate(){
      panel.scrollTop=0;
      viewer=viewers.find(row=>String(row.id)===email.value);
      grid.replaceChildren();
      saved.replaceChildren();
      preview.hidden=controls.hidden=!viewer;
      done.hidden=draft.hidden=back.hidden=confirm.hidden=true;
      save.disabled=true;
      save.hidden=cancel.hidden=false;
      if(!viewer){
        status.textContent="Choose the email used to sign in. A Team name alone doesn’t grant access.";
        add(saved,"b","","Current access · "+viewers.length+" sign-ins");
        for(const row of viewers){
          const line=add(saved,"div","accessRow");
          const label=add(line,"span");
          add(label,"b","",row.email);
          add(label,"small","",(row.pending?"Pending · ":"")+(row.member?row.member+" · ":"")+names(row.tabs));
          action(line,"Select",()=>{email.value=String(row.id);populate()}).setAttribute("aria-label","Select "+row.email);
        }
        return;
      }
      add(saved,"b","","Saved access · "+viewer.tabs.length+" of "+allowed.length+" tabs");
      add(saved,"div","",names(viewer.tabs));
      const role=viewer.role==="contributor"?"Contributor · Can edit the schedule from Gantt or Tasks":"View only";
      add(saved,"small","",(viewer.pending?"Pending invitation · ":"")+role+(viewer.member?" · Linked to "+viewer.member:""));
      menus=new Map();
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
      tabVisibilityControls(grid,update);
      update();
    }
    function update(){
      const tabs=selection();
      const same=allowed.every(key=>viewer.tabs.includes(key)===tabs.includes(key));
      const link=person&&viewer.member!==person.name;
      draft.hidden=same;
      save.disabled=same&&!link;
      save.hidden=cancel.hidden=false;
      done.hidden=back.hidden=confirm.hidden=true;
      const change=link?" Saving links this email to "+person.name+(viewer.member?" instead of "+viewer.member:"")+".":"";
      const shared=allowed.includes("pipeline")?" Gantt and Tasks share a schedule. Pipeline and Prospects share records.":" Gantt and Tasks share a schedule.";
      status.textContent=(same?"Saved tabs shown above.":"Unsaved · "+names(tabs))+change+(same?"":shared);
    }
    function submit(){
      if(save.disabled||!active())return;
      if(selection().length)return persist(false);
      status.textContent="Hide every tab for "+viewer.email+"? They won’t be able to open this plan or its files. You can restore tabs here.";
      save.hidden=cancel.hidden=true;
      back.hidden=confirm.hidden=false;
      back.focus();
    }
    async function persist(confirmHideAll){
      if(!active()||save.disabled||(!selection().length&&!confirmHideAll))return;
      const existing=plan.team.some(m=>m.type==="human"&&m.name===viewer.member)?viewer.member:null;
      const body={id:viewer.id,email:viewer.email,member:person?.name??existing,
        revision:viewer.revision,projectRevision,tabs:selection(),confirmHideAll};
      for(const el of root.querySelectorAll("select,button"))el.disabled=true;
      status.textContent="Saving…";
      try{
        const result=await fetch(endpoint,{...options,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
        if(!result.ok)throw Error("Save failed");
        const data=await readRoster();
        const current=data.viewers.find(row=>row.email===body.email);
        if(current?.revision!==body.revision+1||current.member!==body.member||
          JSON.stringify(current.tabs)!==JSON.stringify(body.tabs))throw Error("Save not verified");
        if(!active())return;
        viewers=data.viewers;
        for(const el of root.querySelectorAll("select,button"))el.disabled=false;
        populate();
        done.hidden=false;
        cancel.hidden=true;
        status.textContent="Saved for "+viewer.email+" · "+names(viewer.tabs)+". Takes effect on refresh.";
        panel.scrollTop=0;
        preview.focus({preventScroll:true});
      }catch{
        if(!active())return;
        status.textContent="Couldn’t confirm the save. Check current access before trying again.";
        action(footer,"Check current access",()=>openPermissions(person),"cancel");
      }
    }
    email.onchange=populate;
    grid.addEventListener("change",update);
    populate();
  }
}
