// The editor uses the same panel for a member, their profile and assigned tasks.
// Keep the roster interactive beside the profile. Forms and phone views are modal.
const memberPhone=matchMedia("(max-width:680px)");
let memberView;

function memberRows(){
  return [...get("team").querySelectorAll(".member:not([hidden]) button.memberHeading")];
}
function openTeamMember(name){
  selectSection("team");
  const row=[...get("team").querySelectorAll(".member")].find(el=>el.dataset.name===name);
  if(!row)return;
  if(row.hidden)get("team").querySelector(".directoryReset").click();
  row.scrollIntoView({block:"nearest",behavior:"instant"});
  row.querySelector("button.memberHeading").click();
}
function clearMember(restore){
  const {trigger,name,scrollTop}=memberView;
  trigger.removeAttribute("aria-current");
  memberView=null;
  if(restore&&section==="team"){
    const row=memberRows().find(button=>button.closest(".member").dataset.name===name);
    get("team").scrollTop=scrollTop;
    (row||get("teamTab")).focus({preventScroll:true});
    row?.scrollIntoView({block:"nearest",behavior:"instant"});
  }
}
panel.addEventListener("close",()=>{
  if(!panel.open&&memberView)clearMember(true);
});
// Close before another command reuses #panel. A different row updates it in place.
function dismissMember(event){
  if(!memberView||memberView.back||panel.contains(event.target)||event.target.closest("#team tr.member"))return;
  clearMember(false);
  panel.close();
}
document.addEventListener("click",dismissMember,true);
document.addEventListener("change",dismissMember,true);
document.addEventListener("keydown",event=>{
  if(event.key==="Escape"&&memberView&&panel.open&&!panel.matches(":modal")){
    event.preventDefault();
    panel.close();
  }
});

function memberPanelMode(){
  const modal=memberPhone.matches||!!memberView.back;
  if(panel.open&&panel.matches(":modal")!==modal)panel.close();
  if(!panel.open){
    if(modal)panel.showModal();
    else panel.show();
  }
}
memberPhone.addEventListener("change",()=>{
  if(memberView&&panel.open)memberPanelMode();
});
function presentMemberPanel(){
  const header=get("eyebrow");
  const {trigger,back}=memberView;
  if(back){
    header.replaceChildren();
    action(header,"Back to member",()=>{if(leaveTask())back()},"memberBack");
  }else{
    const buttons=memberRows();
    const index=buttons.indexOf(trigger);
    if(buttons.length>1){
      for(const [offset,label,icon] of [[-1,"Previous member","‹"],[1,"Next member","›"]]){
        const other=buttons[index+offset];
        const control=button(header,"memberStep",label,()=>other.click());
        control.textContent=icon;
        control.disabled=!other;
      }
    }
  }
  memberPanelMode();
}

function openMember(member,trigger){
  memberView?.trigger.removeAttribute("aria-current");
  trigger.setAttribute("aria-current","true");
  memberView={trigger,name:member.name,scrollTop:memberView?.scrollTop??get("team").scrollTop};
  const kind={human:"Person",agent:"AI teammate",unlinked:"Guest"}[member.type];
  const subtitle=[kind,member.role].filter(Boolean).join(" · ");
  const profile=document.createElement("div");
  profile.className="memberProfile";
  function showProfile(){
    memberView.back=null;
    showPanel("Team member",member.name,subtitle,palette[0][0]);
    if(viewerPermissions&&member.type==="human"&&profile.querySelector(".memberFacts dd"))
      profile.querySelector(".memberFacts dd").textContent=accessLabel(member);
    content.append(profile);
  }
  showProfile();
  trigger.scrollIntoView({block:"nearest",behavior:"instant"});

  // Back discards the unsaved form. Restore the original controls and reading position.
  function drillDown(open){
    return event=>{
      const scroll=panel.scrollTop;
      const origin=event.currentTarget;
      memberView.back=()=>{
        showProfile();
        origin.focus({preventScroll:true});
        panel.scrollTo({top:scroll,behavior:"instant"});
      };
      open();
    };
  }
  if(member.type!=="unlinked"){
    const facts=add(profile,"dl","memberFacts");
    const agent=member.type==="agent";
    add(facts,"dt","",agent?"Supervisor":"Access level");
    add(facts,"dd","",agent?member.supervisor||"Unassigned":accessLabel(member));
    if(member.responsibilities){
      add(facts,"dt","","Responsibilities");
      add(facts,"dd","",member.responsibilities);
    }
    if(agent){
      for(const key of ["skills","context"]){
        add(facts,"dt","",assignmentFields[key][0]);
        assignmentDisplay(add(facts,"dd"),key,member[key]);
      }
      add(facts,"dt","","Declared permissions");
      add(facts,"dd","",member.permissions||"Not specified");
      add(profile,"p","memberHint","Skills and context describe the assignment. AI teammates need an authorized host to run.");
    }
    const actions=add(profile,"div","viewActions");
    if(tabLevel("team")==="edit")viewAction(actions,"Edit profile",drillDown(()=>showMember(member,member.type)),"edit");
    if(!agent&&!previewSession)viewAction(actions,"Permissions",drillDown(()=>memberSettings(member)),"settings");
  }
  if(!showsSchedule())return;
  const list=memberTasks(scopedPlan,member.name);
  const work=add(profile,"section","memberWork");
  const heading=add(work,"div","memberWorkHeading");
  add(heading,"h3","","Assigned work");
  if(list.length)action(heading,"View assigned work",()=>{
    clearMember(false);
    panel.close();
    filterByPerson(member.name);
    get(section+"Tab").focus({preventScroll:true});
  });
  if(plan.type==="role")add(work,"small","memberWeek",get("weekStart").selectedOptions[0].textContent);
  memberProgress(work,list);
  for(const task of list.sort((a,b)=>(a.status==="Done")-(b.status==="Done"))){
    const link=button(work,"memberTask",task.name+" · "+task.status,drillDown(()=>showTask(task)));
    add(link,"span","",task.name);
    add(link,"small","",task.status).dataset.state=task.status;
  }
}
