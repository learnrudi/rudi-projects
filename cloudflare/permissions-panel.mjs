// Hosted owners can link approved sign-ins. Direct grants require a server capability.
if(cloudflareProject&&plan&&["owner","manager"].includes(document.body.dataset.projectRole)&&document.body.dataset.permissions){
  const ownerOnly=document.body.dataset.permissions==="owner-only";
  const manager=document.body.dataset.projectRole==="manager";
  const endpoint=location.pathname.replace(/\/$/,"")+"/permissions";
  const options={redirect:"error",mode:"same-origin",cache:"no-store"};
  const title=key=>key==="board"?"Board":key==="calendar"?"Calendar":get((key==="tasks"?"list":key)+"Tab").textContent;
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
    const res=await fetch(endpoint,{...options,signal:AbortSignal.timeout(20000)});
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
      add(content,"p","helper",document.body.dataset.clientPortal==="true"?
        "Only the portal owner can open this project. Team profiles do not grant access.":
        "This original project is owner-only. Use Save online to make a separate plan where you can invite teammates and choose their tabs.");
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
      if(manager||ctx.sample)return showSignins({...ctx,person:null});
      return chooseLink(ctx);
    }
    const saved=add(root,"div","accessSummary");
    add(saved,"b","","Current access · "+viewers.length+" sign-ins");
    if(ctx.managed)add(saved,"div","","You can manage existing Viewers and Contributors within your assigned tabs.");
    else if(ctx.sample)add(saved,"div","","Sample sign-ins · Preview changes without changing access.");
    else add(saved,"div","",owner+" · Owner · Full access");
    for(const row of viewers){
      const line=add(saved,"div","accessRow");
      const label=add(line,"span");
      add(label,"b","",row.email);
      add(label,"small","",(row.pending?"Pending · ":"")+(row.member||"No linked profile"));
      add(label,"small","",(row.role??"viewer")+" · "+names(row.tabs));
      action(line,"Select",()=>editTabs(ctx,row)).setAttribute("aria-label","Select "+row.email);
    }
    if(!viewers.length){
      status.textContent=onlinePlan?"Invite a teammate, then choose their tabs before sharing the link.":"No approved teammates yet.";
      if(onlinePlan&&!manager)action(root,"Invite team",inviteTeam);
    }
  }
  function grantReceipt(person,result,viewerOnly){
    const sent=result.delivery==="sent",failed=result.delivery==="failed";
    const title=failed?"Access saved, email unconfirmed":sent?"Invitation sent":"Access granted";
    showPanel(plan.name,title,person+" can sign in now. "+(failed?
      (viewerOnly?"Copy the link below to share it with them.":"Copy the link below or try sending it again from Share project."):sent?
      "The invitation includes this project link.":"No email was sent. You can share this link whenever you’re ready."),palette[0][0]);
    const box=add(content,"div","accessSummary grantReceipt");
    const link=add(box,"input");
    link.readOnly=true;
    link.setAttribute("aria-label","Project link");
    link.value=result.url;
    link.onclick=()=>link.select();
    const status=add(box,"p");
    status.setAttribute("role","status");
    const actions=add(box,"div","editActions");
    action(actions,"Copy project link",async()=>{
      try{await navigator.clipboard.writeText(link.value);status.textContent="Link copied."}
      catch{link.select();status.textContent="Copy the selected link."}
    });
    action(actions,"Done",()=>panel.close(),"saveEdit");
  }

  // New addresses use explicit, per-project tabs. Existing accounts retain the
  // original link-and-preview flow. Portals must opt in and are viewer-only.
  function newAccess(root,viewer,data,choice,changed){
    const {canEmail,viewerOnly}=data.sharing;
    const label=add(root,"label","accessRow");
    add(label,"span","","Project access");
    const access=add(label,"select");
    access.setAttribute("aria-label","Project access");
    add(access,"option","","Team only").value="none";
    add(access,"option","","View only").value="viewer";
    if(!viewerOnly)add(access,"option","","Contributor").value="contributor";
    access.value=choice.teamOnly?"none":"viewer";
    const notify=add(root,"label","accessRow sendInvite");
    add(notify,"span","","Send invite");
    const check=add(notify,"input");
    check.type="checkbox";
    check.checked=choice.checked;
    const note=add(root,"div","editInfo");
    const tabsPanel=add(root,"details","grantTabs");
    const summary=add(tabsPanel,"summary");
    const grid=add(tabsPanel,"div","memberPermissions");
    tabsPanel.open=!!viewerOnly;
    let picker,edited=false;
    function refresh(){
      const tabs=picker?.selection()??[];
      summary.textContent="Visible tabs · "+(tabs.length>3?tabs.length+" of "+data.allowed.length:names(tabs));
      let text="They can sign in immediately. ";
      if(check.checked&&!canEmail)text="Email delivery is unavailable. Uncheck Send invite to grant access without emailing.";
      else text+=check.checked?"We’ll email the project link.":"No email will be sent.";
      if(viewerOnly){
        text="Saving approves this email for the client portal. "+text;
        if(tabs.some(id=>["tasks","gantt","board","calendar","library"].includes(id)))text+=" Only reviewed content is visible.";
      }else{
        if(tabs.some(id=>id==="tasks"||id==="gantt"))
          text+=viewer.role==="contributor"?" They can edit the full schedule.":" They can read the full schedule.";
        else if(tabs.some(id=>id==="board"||id==="calendar"))text+=" They can read the full schedule.";
        if(tabs.includes("library"))text+=" Library includes every file.";
      }
      note.textContent=access.value==="none"?"Only the name and role will be saved. No sign-in or email.":text;
      changed();
    }
    function choose(){
      viewer.role=access.value;
      choice.teamOnly=access.value==="none";
      tabsPanel.hidden=notify.hidden=choice.teamOnly;
      if(!tabsPanel.hidden){
        viewer.tabs=edited?picker.selection():viewer.role==="contributor"?["overview","tasks"]:["overview"];
        grid.replaceChildren();
        picker=tabPicker(grid,viewer,data.allowed,()=>{edited=true;refresh()});
      }
      refresh();
    }
    check.onchange=()=>{choice.checked=check.checked;refresh()};
    access.onchange=choose;
    choose();
    return {selection:()=>picker?.selection()??[],send:()=>check.checked,ready:()=>!check.checked||canEmail};
  }

  // This replaces only the new human form for owners of shared projects.
  // The sign-in never enters the editable plan, exports or task-assignee data.
  if(!ownerOnly&&!manager)viewerPermissions.addHuman=addHuman;
  function addHuman(){
    const {form,field}=editor();
    form.classList.add("permissionsEditor");
    const name=field("Name","text","",{required:true,max:100});
    const role=field("Role","text","",{max:120});
    const email=field("Sign-in email","email","",{wide:true,max:254});
    email.autocomplete="off";
    email.placeholder="Optional · Enter an approved email";
    const optionsList=add(form,"datalist");
    optionsList.id="availableSignins";
    email.setAttribute("list",optionsList.id);
    const hint=add(form,"div","editInfo");
    hint.id="signinHint";
    hint.setAttribute("role","status");
    email.setAttribute("aria-describedby",hint.id);
    const choices=add(form,"div","memberPermissions");
    const footer=add(form,"div","editActions");
    const status=add(footer,"div","editInfo");
    status.setAttribute("role","status");
    const cancel=action(footer,"Cancel",()=>panel.close(),"cancel");
    const save=add(footer,"button","saveEdit","Save member");
    save.type="submit";
    const back=action(footer,"Go back",update,"cancel");
    const confirm=add(footer,"button","saveEdit","Confirm hide all");
    confirm.type="submit";
    let data,unavailable=false,viewer,picker,saving=false;
    const choice={checked:true,teamOnly:false};
    const address=()=>email.value.trim().toLowerCase();
    const active=()=>form.isConnected&&panel.open;
    const eligible=row=>!row.member&&!row.pending;
    function update(){
      if(saving)return;
      save.textContent="Save member";
      cancel.hidden=save.hidden=false;
      back.hidden=confirm.hidden=true;
      if(choice.teamOnly){
        save.textContent="Add to team";
        save.disabled=false;
        status.textContent="";
        return;
      }
      save.disabled=!!address()&&!viewer;
      if(viewer?.fresh){
        if(!picker)return;
        const tabs=picker.selection();
        save.textContent=picker.send()?"Save and send invite":"Grant access";
        save.disabled=!tabs.length||!picker.ready();
        status.textContent=!tabs.length?"Select a tab or choose Team only.":tabs.length>3?viewer.email+" · "+names(tabs):"";
        return;
      }
      status.textContent=viewer?(picker.same()?"Keep saved tabs":"Save changes")+" · "+viewer.email+" · "+names(picker.selection()):"";
    }
    function match(){
      const value=address();
      if(viewer&&viewer.email===value)return;
      choices.replaceChildren();
      viewer=picker=null;
      const row=data?.viewers.find(item=>item.email===value);
      if(!value&&data?.sharing)hint.textContent="Leave blank for Team only. Enter an email to choose access and whether to send an invite.";
      else if(!value)hint.textContent=data&&!data.viewers.some(eligible)?
        "No unlinked, approved sign-ins available. Leave blank to add a profile only.":
        "Leave blank to add a profile only. An approved email links automatically when you save.";
      else if(unavailable)hint.textContent="Couldn’t check sign-ins. Reopen the form or clear the email to add a profile only.";
      else if(!data)hint.textContent="Checking approved sign-ins…";
      else if(choice.teamOnly&&(row||value===data.owner)){
        hint.textContent="Team only. This sign-in will stay unchanged.";
        action(choices,"Review sign-in",()=>{choice.teamOnly=false;match()});
      }
      else if(data.owner===value)hint.textContent="The owner already has full access. Use a different email or leave it blank.";
      else if(!row&&data.sharing){
        if(!email.validity.valid||!/^.+@[^@]+[.][^@]+$/.test(value))hint.textContent="Enter a full email address or clear it for Team only.";
        else{
          hint.textContent="";
          viewer={fresh:true,email:value,revision:0};
          picker=newAccess(choices,viewer,data,choice,update);
        }
      }
      else if(!row)hint.textContent="No approved match on this project. Check the address or clear it to add a profile only. No invitation will be sent.";
      else if(row.member)hint.textContent="Already linked to "+row.member+". Open their Permissions to review this sign-in.";
      else if(row.pending)hint.textContent="Invitation pending. They must accept it first. Use Manage access to set tabs before acceptance.";
      else{
        viewer=row;
        hint.textContent="Approved · "+(row.role==="manager"?"Manager":row.role==="contributor"?"Contributor":"View only")+" · "+row.email;
        const summary=add(choices,"div","accessSummary");
        add(summary,"b","","Saved access · "+row.tabs.length+" of "+data.allowed.length+" tabs");
        add(summary,"div","",names(row.tabs));
        picker=tabPicker(choices,row,data.allowed,update);
      }
      update();
    }
    name.focus();
    email.addEventListener("input",match);
    email.addEventListener("change",match);
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if(saving||!active())return;
      if(!choice.teamOnly&&address()!==(viewer?.email??"")){match();return}
      let next;
      try{next=putMember(plan,{type:"human",name:name.value,role:role.value})}
      catch(error){status.textContent=error.message;return}
      if(!viewer||choice.teamOnly){
        commit(next);
        panel.close();
        return;
      }
      if(save.disabled)return;
      const tabs=!viewer.fresh&&picker.same()?null:picker.selection();
      if(tabs?.length===0&&event.submitter!==confirm){
        status.textContent="Hide every tab for "+viewer.email+"? They won’t be able to open this plan or its files.";
        cancel.hidden=save.hidden=true;
        back.hidden=confirm.hidden=false;
        confirm.focus();
        return;
      }
      saving=true;
      for(const el of form.elements)el.disabled=true;
      status.textContent="Saving member and access…";
      const close=get("closeDetails");
      close.disabled=true;
      const prevent=event=>event.preventDefault();
      panel.addEventListener("cancel",prevent);
      const person=next.team.at(-1);
      const details=viewer.fresh?{action:"grantHuman",sendInvite:picker.send()}:
        {action:"add",id:viewer.id,revision:viewer.revision,confirmHideAll:event.submitter===confirm};
      const body={...details,email:viewer.email,accessRole:viewer.role??"viewer",
        member:person.name,role:person.role,projectRevision:data.projectRevision,tabs};
      try{
        const res=await fetch(endpoint,{...sameOriginPost,cache:"no-store",headers:{"Content-Type":"application/json"},
          body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
        if(res.status===409){
          status.textContent=viewer.fresh&&!data.sharing.viewerOnly?"Nothing saved. Reload to check changes. For an earlier invitation or removed sign-in, use Share project.":
            "The project or sign-in changed. Nothing saved. Reload before trying again.";
          action(footer,"Reload project",()=>location.reload(),"cancel");
          return;
        }
        if(viewer.fresh&&res.status===400){
          for(const el of form.elements)el.disabled=false;
          saving=false;
          update();
          hint.textContent="Check the email address and the selected tabs.";
          email.focus();
          return;
        }
        if(!res.ok)throw Error("Member not saved");
        const result=await res.json();
        if(!result.revision||!result.linkId)throw Error("Incomplete response");
        revision=result.revision;
        plan=next;
        lastUndo=null;
        const reread=await readRoster();
        const row=reread.viewers.find(item=>item.email===body.email);
        if(row?.linkId!==result.linkId||row.member!==person.name||
          !viewer.fresh&&row.revision!==viewer.revision+(tabs===null?0:1)||
          JSON.stringify(row.tabs)!==JSON.stringify(tabs??viewer.tabs))throw Error("Check saved access");
        render();
        if(active())panel.close();
        storageMessage("Private project · Saved to Cloudflare");
        if(viewer.fresh)grantReceipt(person.name,result,data.sharing.viewerOnly);
        else notice("Added "+person.name+" · "+row.email+" · "+names(row.tabs));
      }catch{
        status.textContent="Couldn’t confirm this save. Reload to check Team and saved access before trying again.";
        action(footer,"Reload project",()=>location.reload(),"cancel");
      }finally{
        close.disabled=false;
        panel.removeEventListener("cancel",prevent);
      }
    });
    match();
    readRoster().then(current=>{
      if(!active())return;
      data=current;
      if(data.sharing)email.placeholder="Optional · name@company.com";
      for(const row of data.viewers.filter(eligible))add(optionsList,"option").value=row.email;
      match();
    }).catch(()=>{if(active()){unavailable=true;match()}});
  }
  function chooseLink(ctx){
    const {root,status,person,viewers}=ctx;
    const free=viewers.filter(row=>!row.member);
    status.textContent=free.length?"No sign-in linked. Check the email before linking it to "+person.name+".":
      "No unlinked sign-ins available. Each email can belong to only one profile on this project.";
    if(!free.length){
      if(onlinePlan&&!manager)action(root,"Invite team",inviteTeam);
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
      const result=await fetch(endpoint,{...sameOriginPost,cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!result.ok)throw Error("Save failed");
      const data=await readRoster();
      if(!active())return;
      const current=data.viewers.find(row=>row.email===body.email);
      if(!current||current.member!==(body.action==="unlink"?null:body.member))throw Error("Check link");
      if(!body.action&&((typeof body.revision==="number"?current.revision!==body.revision+1:current.revision===body.revision)||current.linkId!==body.linkId||
         JSON.stringify(current.tabs)!==JSON.stringify(body.tabs)||body.policy&&body.tabs.length&&
         (current.first!==body.policy.first||current.role!==body.policy.role)))throw Error("Check tabs");
      Object.assign(ctx,data);
      return current;
    }catch{
      if(!active())return;
      status.textContent="Couldn’t confirm the save. Check current access before trying again.";
      action(root,"Check current access",()=>openPermissions(person));
    }
  }
  function tabPicker(root,viewer,allowed,changed,ctx){
    let preview,draft;
    const layout=ctx&&accessLayout(root,viewer,allowed,title,changed,manager,document.body.dataset.clientPortal==="true");
    if(!viewer.fresh&&!manager){
      const controls=add(root,"div","accessPreviews");
      preview=action(controls,"Preview saved tabs",()=>openPreview());
      draft=action(controls,"Preview changes",()=>openPreview(selection()));
    }
    const grid=add(root,"div","accessGrid");
    const menus=new Map();
    for(const key of allowed){
      const label=title(key);
      const line=layout?add(grid,"div","grantRow"):grid;
      const row=add(line,"label","accessRow");
      add(row,"span","",label);
      const select=add(row,"select");
      select.setAttribute("aria-label",label);
      add(select,"option","","Hidden").value="hidden";
      const edit=viewer.role==="manager"&&["overview","team","tasks","gantt","board","calendar","library"].includes(key)||
        viewer.role==="contributor"&&["tasks","gantt"].includes(key);
      add(select,"option","",edit?"Can edit":"View only").value="view";
      select.value=viewer.tabs.includes(key)?"view":"hidden";
      menus.set(key,select);
      layout?.attach(key,line,select,()=>select.value!=="hidden");
    }
    const selection=()=>layout?layout.visible():(viewer.first?[...new Set([...viewer.tabs,...allowed])]:allowed)
      .filter(key=>menus.get(key).value!=="hidden");
    function openPreview(tabs){
      const suffix=tabs?"/draft/"+allowed.map(key=>Number(tabs.includes(key))).join("")+(layout?"/"+layout.preview(allowed):""):"";
      window.open(location.pathname+"/preview/"+viewer.id+suffix,"_blank","noopener");
    }
    const same=()=>{
      if(layout)return layout.same();
      const tabs=selection();
      return allowed.every(key=>viewer.tabs.includes(key)===tabs.includes(key));
    };
    function update(){
      layout?.refresh();
      if(draft)draft.hidden=same();
      changed();
    }
    if(draft)draft.hidden=true;
    tabVisibilityControls(grid,update);
    if(layout&&grid.querySelector(".tabVisibility"))grid.prepend(grid.querySelector(".tabVisibility"));
    grid.addEventListener("change",update);
    layout?.refresh(layout.original);
    return {selection,same,preview,layout,draft};
  }
  function editTabs(ctx,viewer,complete=false){
    const {root,status,person,allowed,projectRevision}=ctx;
    root.replaceChildren();
    panel.scrollTop=0;
    const saved=add(root,"div","accessSummary");
    add(saved,"b","",viewer.email);
    const role=viewer.role==="manager"?"Manager":viewer.role==="contributor"?"Contributor":"View only";
    add(saved,"div","",(viewer.member||"No linked profile")+" · "+role+(viewer.pending?" · Pending":""));
    add(saved,"strong","","Saved access · "+viewer.tabs.length+" of "+allowed.length+" tabs");
    add(saved,"div","",names(viewer.tabs));
    const {selection,same:unchanged,preview,layout,draft}=tabPicker(root,viewer,allowed,update,ctx);
    const unlink=viewer.member&&!manager&&!ctx.sample?action(root,"Unlink sign-in",()=>confirmLink(ctx,viewer)):null;
    const footer=add(root,"div","editActions");
    footer.append(status);
    const cancel=action(footer,person?"Cancel":"All sign-ins",()=>person?panel.close():showSignins(ctx),"cancel");
    const done=action(footer,"Done",()=>panel.close(),"cancel");
    const save=action(footer,"Save permissions",submit,"saveEdit");
    const back=action(footer,"Go back",update,"cancel");
    const confirm=action(footer,"Confirm hide all",()=>saveTabs(true),"saveEdit");
    function update(){
      const tabs=selection();
      const same=unchanged();
      if(unlink)unlink.hidden=!same;
      save.disabled=same;
      save.hidden=!!ctx.sample;
      cancel.hidden=false;
      if(draft)draft.hidden=same;
      done.hidden=back.hidden=confirm.hidden=true;
      const shared=allowed.includes("pipeline")?" Pipeline and Prospects share records.":"";
      status.textContent=(ctx.sample?"Preview only":same?"Current":"Unsaved")+" · "+viewer.email+
        (same?"":" · "+tabs.length+" visible. Work views share a schedule."+shared);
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
      const current=await persist(ctx,{id,email,member,linkId,revision,projectRevision,tabs:selection(),policy:layout.policy(),confirmHideAll});
      if(current)editTabs(ctx,current,true);
    }
    update();
    if(complete){
      done.hidden=false;
      cancel.hidden=!!person;
      status.textContent="Saved for "+viewer.email+" · "+names(viewer.tabs)+". Takes effect on refresh.";
      (preview??done).focus({preventScroll:true});
    }
  }
}
