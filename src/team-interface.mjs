let rosterFilter="all";
function rosterTools(root){
  const bar=add(root,"div","rosterBar");
  const options=add(bar,"div","teamFilter");
  options.setAttribute("role","group");
  options.setAttribute("aria-label","Team type");
  const buttons=[];
  for(const [value,label] of [["all","All"],["human","People"],["agent","AI teammates"]]){
    const control=action(options,label,()=>{rosterFilter=value;refresh()},"teamChoice");
    control.value=value;
    buttons.push(control);
  }
  const empty=add(root,"p","helper");
  function refresh(){
    const members=[...root.querySelectorAll(".member[data-type]")];
    for(const button of buttons){
      button.setAttribute("aria-pressed",String(button.value===rosterFilter));
      const count=members.filter(row=>button.value==="all"||button.value===row.dataset.type).length;
      button.dataset.count=count;
    }
    for(const member of members)member.hidden=rosterFilter!=="all"&&member.dataset.type!==rosterFilter;
    empty.hidden=members.some(row=>!row.hidden);
    empty.textContent=rosterFilter==="agent"?"No AI teammates visible.":rosterFilter==="human"?"No people visible.":"No team members yet.";
  }
  return {refresh};
}

// Included only in the connected document. Everything in the drawer is a
// request to the server. The server independently resolves the signed-in actor.
const tabNames={overview:"Overview",team:"Team",gantt:"Gantt",tasks:"Tasks",
  deliverables:"Deliverables",analytics:"Analytics",library:"Library"};
function managedRecords(root,key){
  const items=current.records?.[key]??[];
  if(key==="library"){
    const docs=items.map(({name,section})=>({title:name,section}));
    return drawLibrary(root,null,{folders:[],items:docs});
  }
  if(key==="analytics"&&tasks.length){
    const counts=Object.fromEntries(statuses.map(state=>[state,tasks.filter(t=>t.status===state).length]));
    statusChart(add(root,"div","analyticsReport managedStatus"),counts);
  }
  for(const item of items){
    const row=add(root,"article","managedRecord");
    add(row,"h3","",item.title??item.name??item.settings);
    if(item.body)add(row,"p","",item.body);
  }
  if(!items.length&&!(key==="analytics"&&tasks.length))add(root,"p","helper","No items to show.");
}
function manageMembers(list){
  const team=get("team");
  team.replaceChildren();
  viewHeading(team,"Team");
  team.classList.add("permissionsTeam");
  const roster=rosterTools(team);
  add(team,"p","helper","Set member access or preview the tasks they can see.");
  const message=add(team,"div","teamNotice");
  message.setAttribute("role","status");
  for(const person of list){
    const row=add(team,"div","member");
    const profile=plan.team.find(m=>m.id===person.id);
    row.dataset.type=profile?.type??"human";
    const line=add(row,"div","memberHeading teamLine");
    add(line,"small","caption",row.dataset.type==="human"?"Person":"AI teammate");
    const label=add(line,"span");
    add(label,"b","",person.name);
    const role=person.internal?hostRole(person.role):"Restricted partner";
    const tabs=person.visibleTabs===1?"1 tab":person.visibleTabs+" tabs";
    add(label,"small","",person.enabled?role+" · "+tabs:role+" · Access revoked");
    if(profile?.supervisor)add(label,"small","","Supervisor · "+profile.supervisor);
    memberProgress(line,memberTasks(plan,person.name));
    if(person.enabled){
      const rights=add(line,"div","teamBadges");
      if(person.edits)add(rights,"small","","Task editing");
      if(person.delegated)add(rights,"small","","Reassignment");
    }
    if(person.role==="owner")continue;
    if(person.hasTasks&&tasks.length){
      const preview=action(line,"Task access",()=>accessPanel(person.id));
      preview.setAttribute("aria-label","Task access for "+person.name);
    }
    const btn=action(line,"Permissions",()=>editPermissions(person),"secondary");
    btn.setAttribute("aria-label","Permissions for "+person.name);
    btn.dataset.memberId=person.id;
  }
  roster.refresh();
}

async function editPermissions(person){
  const token=++serial;
  const memberId=person.id;
  const policyRevision=current.policyRevision;
  showPanel("Team permissions",person.name,person.enabled?"Loading permissions…":"Access revoked",palette[0][0],"team");
  const active=()=>panel.open&&token===serial;
  try{
    const policy=await service({action:"team.read",memberId,policyRevision});
    if(!active())return;
    if(policy.memberId!==memberId||policy.policyRevision!==policyRevision)throw Error("Access changed");
    const {grant,limits,role,internal,projectRevision}=policy;
    const base={memberId,policyRevision,projectRevision};
    const sub=content.querySelector(".subhead");
    sub.textContent=(internal?hostRole(role):"Restricted partner")+
      (grant?" · This project only":" · Access revoked");
    const form=add(content,"div","permissionForm");
    const group=(label)=>{
      const fieldset=add(form,"fieldset");
      add(fieldset,"legend","",label);
      return fieldset;
    };
    function pick(parent,label,items,value){
      const row=add(parent,"label","permissionRow");
      add(row,"span","",label);
      const el=add(row,"select");
      el.setAttribute("aria-label",label);
      for(const [id,text] of items)add(el,"option","",text).value=id;
      el.value=value;
      el.disabled=items.length===1;
      return el;
    }
    const tabs=group("Tab access");
    const levels=[["hidden","Hidden"],["view","View"],["edit","Edit"]];
    const selects={};
    for(const [key,name] of Object.entries(tabNames)){
      const available=levels.slice(0,levels.findIndex(([id])=>id===limits[key])+1);
      selects[key]=pick(tabs,name,available,grant?.tabs[key]??"hidden");
    }
    const rights=internal?group("Task permissions"):null;
    const canEdit=internal&&role==="editor"&&limits.tasks==="edit";
    const field=canEdit&&pick(rights,"Edit task fields",[["no","No"],["yes","Yes"]],grant?.edit?"yes":"no");
    const comments=internal&&pick(rights,"Internal comments",[["none","No access"],["read","Read"],...(canEdit?[["post","Read & post"]]:[])],grant?.comments??"none");
    const keep=grant?.until>Date.now();
    const handoff=canEdit&&pick(rights,"Reassign tasks",[["none","No"],...(keep?[["keep","Keep current"]]:[]),
      ["day","24 hours"],["week","7 days"]],keep?"keep":"none");
    const hint=add(form,"p","accessHint");
    const status=add(form,"div","permissionStatus");
    status.setAttribute("role","status");
    const expires=keep?add(rights,"small","","Delegated until "+new Date(grant.until).toLocaleString(undefined,
      {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+"."):null;
    const footer=add(form,"div","editActions");
    const cancel=action(footer,"Cancel",()=>panel.close(),"cancel");
    const save=action(footer,grant?"Save permissions":"Restore access",()=>commit(false),"saveEdit");
    const setting=()=>({
      tabs:Object.fromEntries(Object.entries(selects).map(([key,el])=>[key,el.value])),
      edit:field?.value==="yes",comments:comments?.value||"none",handoff:handoff?.value||"none"
    });
    const changedFrom=JSON.stringify(setting());
    function update(){
      const edit=selects.tasks.value==="edit";
      const hidden=selects.tasks.value==="hidden";
      if(canEdit){
        field.disabled=handoff.disabled=!edit;
        if(!edit){field.value="no";handoff.value="none"}
        comments.querySelector('[value="post"]').disabled=!edit;
        if(!edit&&comments.value==="post")comments.value="read";
      }
      if(internal){
        comments.disabled=hidden;
        if(hidden)comments.value="none";
      }
      if(expires)expires.hidden=handoff.value!=="keep";
      hint.textContent=!internal?"Workspace restrictions limit this member to approved views.":
        canEdit&&!edit?"Set Tasks to Edit to allow changes, posting or reassignment.":
        "Individual work items can have additional restrictions.";
      const empty=Object.values(selects).every(el=>el.value==="hidden");
      save.disabled=empty||changedFrom===JSON.stringify(setting());
      status.textContent=empty?(grant?"Choose a visible tab or revoke access.":"Choose at least one visible tab."):"";
    }
    tabVisibilityControls(tabs,update);
    form.onchange=update;
    update();
    if(grant){
      const revoke=action(footer,"Revoke access",()=>{
        form.onchange=null;
        for(const el of form.querySelectorAll("select,.tabVisibility button"))el.disabled=true;
        revoke.remove();
        save.remove();
        status.textContent="Remove "+person.name+"’s access to this project? Their work will be kept.";
        cancel.textContent="Cancel";
        action(footer,"Confirm revoke",()=>commit(true),"revokeAccess").focus();
      },"revokeAccess");
    }
    async function commit(revoke){
      if(!active()||teamSaving)return;
      teamSaving=true;
      for(const el of form.querySelectorAll("select,button"))el.disabled=true;
      status.textContent="Saving…";
      try{
        const result=await service({...base,...(revoke?{action:"team.revoke"}:{action:"team.save",settings:setting()})});
        if(!result?.saved||!current)throw Error("Recheck permissions");
        const fresh=await service({action:"workspace"});
        if(!current)return;
        if(panel.open)panel.close();
        displayWorkspace(fresh);
        const notice=get("team").querySelector(".teamNotice");
        if(notice)notice.textContent=(revoke?"Access revoked for ":"Permissions saved for ")+person.name+".";
        get("team").querySelector('[data-member-id="'+memberId+'"]')?.focus({preventScroll:true});
      }catch{blockView()}
      finally{teamSaving=false}
    }
  }catch{if(active())blockView()}
}

let teamSaving=false,checkingAccess=false;
async function checkSession(){
  if(!current?.teamPermissions||checkingAccess||teamSaving)return;
  checkingAccess=true;
  const previous=current;
  try{
    const fresh=await service({action:"team.version"});
    if(previous===current&&!teamSaving&&fresh.policyRevision!==current.policyRevision)blockView();
  }catch{if(previous===current&&!teamSaving)blockView()}
  finally{checkingAccess=false}
}
window.addEventListener("focus",checkSession);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkSession()});
setInterval(checkSession,5000);

function hostRole(role){
  return {owner:"Project owner",editor:"Contributor",viewer:"View only"}[role]??"Member";
}
function hostSettings(list){
  showPanel(plan.name,"Project settings","Select a member to manage tab access and task permissions.",palette[0][0]);
  for(const person of list){
    const row=add(content,"div","accessRow");
    const label=add(row,"span");
    add(label,"b","",person.name);
    add(label,"small","",person.internal?hostRole(person.role):"Restricted partner");
    if(person.role!=="owner")action(row,"Permissions",()=>editPermissions(person));
  }
}
