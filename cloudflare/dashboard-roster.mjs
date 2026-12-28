// All changes use the exact visible profile or the initiative's current local name.
function teamPick(parent,label,items,selected){
  const pick=node(parent,"select");
  pick.setAttribute("aria-label",label);
  for(const [value,title] of items)pick.add(new Option(title,value));
  if(selected!==undefined)pick.value=selected;
  return pick;
}
function teamField(form,title,tag,max,value=""){
  const field=node(node(form,"label",title),tag);
  field.maxLength=max;
  field.value=value;
  return field;
}
function teamForm(model,opener,title,subtitle,action,submit){
  message("");
  model.warning.replaceChildren();
  model.list.hidden=true;
  model.editor.replaceChildren();
  const form=node(model.editor,"form",undefined,"teamForm");
  const heading=node(form,"div",undefined,"teamFormHead");
  const caption=node(heading,"div");
  node(caption,"h2",title);
  node(caption,"p",subtitle);
  const area=node(form,"div",undefined,"teamFields");
  const status=node(form,"p");
  status.setAttribute("role","alert");
  const actions=node(form,"div",undefined,"teamActions");
  function close(){
    model.editor.replaceChildren();
    model.list.hidden=false;
    opener.focus({preventScroll:true});
  }
  const cancel=button(actions,"Cancel",close);
  const apply=node(actions,"button",action,"primary");
  apply.type="submit";
  form.setAttribute("aria-label",title);
  form.onkeydown=e=>{
    if(e.key==="Escape"&&!cancel.disabled&&!e.target.matches("select"))close();
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(apply.disabled)return;
    const controls=Array.from(form.elements).filter(el=>!el.disabled);
    for(const el of controls)el.disabled=true;
    try{
      status.textContent="";
      await submit();
      if(form.isConnected)close();
    }catch(error){
      status.textContent=error.message;
      for(const el of controls)el.disabled=false;
    }
  };
  return {area,status,apply,heading,form};
}
function titleEditor(model,opener,m){
  const {area}=teamForm(model,opener,m.directoryName,teamType(m),"Save profile",async()=>{
    const title=input.value.trim();
    if(title!==(m.title||""))await model.save("directoryTitle",
      {profileId:m.profileId,title,revision:m.titleRevision||0},"Directory profile saved.");
  });
  const input=teamField(area,m.type==="agent"?"Specialty":"Organization title","input",60,m.title);
  node(area,"p","This title is searchable in Team. Each initiative keeps its own role.");
  input.focus();
}
function writableTeam(p){
  return p.teamVisible&&p.role==="owner"&&p.planUuid&&p.planRevision&&!p.original&&!p.clientId;
}
function eligibleTeam(m,p){
  return writableTeam(p)&&!p.members.some(other=>other.profileId===m.profileId||
    other.name.toLowerCase()===m.directoryName.toLowerCase());
}
function roleMenu(parent,label,roles,role,editing){
  const items=[["",editing?"No role":"Choose a role"],...roles.map(value=>[value,value])];
  const pick=teamPick(parent,label,items,role||"");
  // Detect the command by index. Every string, including "Custom", is a valid stored label.
  pick.add(new Option("Custom role…",""));
  pick.title=role||"Choose a role";
  return pick;
}
function teamChange(p,m,fields){
  return {id:p.planUuid,revision:p.planRevision,previous:m.name,member:{name:m.name,type:m.type,...fields}};
}
// Retries within this editor must use the same key for a given payload.
function teamWriter(save){
  let last,key;
  return async(action,data,notice,scope)=>{
    const signature=JSON.stringify(data);
    if(signature!==last){key=crypto.randomUUID();last=signature}
    return save(action,{...data,requestId:key},notice,scope);
  };
}
function assignmentEditor(model,existing,custom,opener){
  const {profiles,roles,groups,save,view}=model;
  const plans=model.plans.filter(p=>teamScope(p,view)&&writableTeam(p));
  const old=existing?.m;
  const write=teamWriter(save);
  const subtitle=old?[existing.p.choice,old.title].filter(Boolean).join(" · "):"Reuse a person or AI agent from the directory.";
  const {form,area,status,apply,heading}=teamForm(model,opener,old?.name||"Add to initiative",subtitle,
    old?"Save changes":"Add to initiative",submit);
  const person=()=>old||profiles.get(who.value);
  const plan=()=>existing?.p||plans.find(p=>p.slug===where.value);
  const pick=(label,options)=>teamPick(node(area,"label",label),label,options);
  let who,where,source;
  if(old){
    link(heading,"Open profile",profileHref(old),"openPerson");
    if(old.profileId){
      const edit=button(heading,"Edit profile",()=>titleEditor(model,opener,old));
      form.oninput=()=>{edit.disabled=true};
    }
  }else{
    const eligible=Array.from(profiles.values()).filter(m=>plans.some(p=>eligibleTeam(m,p)));
    if(!eligible.length){
      node(area,"p","All available profiles are already on the selected initiatives.");
      apply.hidden=apply.disabled=true;
      form.querySelector("button").focus();
      return;
    }
    who=pick("Team member",[["","Choose a team member"],...eligible.map(m=>[m.profileId,m.sourceLabel])]);
    where=pick("Initiative",[]);
    source=node(area,"p",undefined,"teamSource");
    who.required=where.required=true;
    who.onchange=destinations;
    where.onchange=supervisors;
  }
  const role=roleMenu(node(area,"label","Role"),"Role on this initiative",roles,old?.role,!!old);
  const group=pick("Group",[["","No group"],...groups.map(g=>[g,g])]);
  group.value=old?.teamGroup||"";
  const other=teamField(area,"Custom role","textarea",120);
  other.rows=2;
  const supervisor=pick("Human supervisor",[]);
  const selected=node(area,"p",undefined,"fullRole");
  const notes=teamField(area,"Responsibilities","textarea",600,old?.responsibilities);
  notes.rows=3;
  notes.parentElement.className="teamNotes";
  notes.placeholder="Optional details for this initiative";
  node(area,"p","Anyone who can view this Team can read these responsibilities. No invitations, access changes or agent runs.");
  function destinations(){
    where.replaceChildren();
    const member=person();
    if(!view.plan)where.add(new Option("Choose an initiative",""));
    for(const p of plans)if(!member?view.plan:eligibleTeam(member,p))where.add(new Option(p.choice,p.slug));
    where.disabled=!member||!!view.plan;
    supervisors();
  }
  function supervisors(){
    const ai=person()?.type==="agent",p=plan();
    if(source)source.textContent=[person()?.sourceLabel,p?.choice].filter(Boolean).join(" → ");
    supervisor.parentElement.hidden=supervisor.disabled=!ai;
    supervisor.required=ai;
    supervisor.replaceChildren(new Option("Choose a supervisor",""));
    if(ai&&p)for(const m of p.members)if(m.type==="human")supervisor.add(new Option(m.name,m.name));
    if(old?.supervisor)supervisor.value=old.supervisor;
    status.textContent=ai&&p&&supervisor.options.length===1?"Add a human to this initiative first.":"";
    apply.disabled=!person()||!p||!!status.textContent;
    fullValues();
  }
  function fullValues(){
    selected.textContent=[role,group,supervisor].map(pick=>pick.value).filter(value=>value.length>24).join(" · ");
  }
  function showCustom(){
    if(!apply.disabled)status.textContent="";
    const show=role.selectedIndex===role.options.length-1;
    fullValues();
    other.parentElement.hidden=other.disabled=!show;
    if(show)other.focus();
  }
  if(custom)role.selectedIndex=role.options.length-1;
  role.onchange=showCustom;
  group.onchange=supervisor.onchange=fullValues;
  if(old)supervisors();
  else destinations();
  (who||role).focus();
  showCustom();
  async function submit(){
    const m=person(),p=plan();
    const customRole=role.selectedIndex===role.options.length-1;
    const value=customRole?other.value.trim():role.value;
    if(!value&&(!old||customRole))throw Error("Enter a role.");
    const changes={role:value,teamGroup:group.value,responsibilities:notes.value.trim()};
    if(m.type==="agent"){
      if(!supervisor.value)throw Error("Choose a human supervisor.");
      changes.supervisor=supervisor.value;
    }
    if(old){
      for(const key of Object.keys(changes))if(changes[key]===(m[key]||""))delete changes[key];
      if(!Object.keys(changes).length)return;
      return write("directoryEdit",teamChange(p,m,changes),m.name+" updated on "+p.name+".",p.slug);
    }
    if(!p||!eligibleTeam(m,p))throw Error("Choose another initiative.");
    const member={name:m.directoryName,type:m.type,...changes};
    return write("directoryAssign",{id:p.planUuid,revision:p.planRevision,profileId:m.profileId,member},
      member.name+" added to "+p.name+".",p.slug);
  }
}
function quickTeamField(parent,model,row,key){
  const {m,p}=row;
  const field={role:"Role",teamGroup:"Group",supervisor:"Supervisor"}[key];
  const label=field+" for "+m.name+" on "+p.choice;
  const previous=m[key]||"";
  const select=key==="role"?roleMenu(parent,label,model.roles,previous,true):
    teamPick(parent,label,key==="teamGroup"?[["","No group"],...model.groups.map(g=>[g,g])]:
      p.members.filter(h=>h.type==="human").map(h=>[h.name,h.name]),previous);
  select.className="cellPick";
  select.title=previous||select.selectedOptions[0]?.text||"";
  select.setAttribute("aria-description",select.title);
  const write=teamWriter(model.save);
  select.onchange=async()=>{
    const custom=key==="role"&&select.selectedIndex===select.options.length-1;
    const next=select.value;
    select.value=previous;
    if(custom)return assignmentEditor(model,row,true,select);
    if(next===previous)return;
    select.disabled=true;
    try{
      const text=field+" updated for "+m.name+" on "+p.choice+".";
      const result=await write("directoryEdit",teamChange(p,m,{[key]:next}),text);
      model.view.offerUndo?.(p.planUuid,m.name,{[key]:previous},result?.appliedRevision,text,label);
    }catch(error){model.warning.textContent=error.message;message(error.message,true)}
    finally{select.disabled=false}
  };
}
function teamUndo(model,box){
  box.setAttribute("role","status");
  model.warning=box;
  model.view.offerUndo=(id,name,changes,revision,text,label)=>{
    const p=model.plans.find(plan=>plan.planUuid===id&&plan.planRevision===revision);
    if(!p||!writableTeam(p)||!box.isConnected)return;
    const m=p.members.find(item=>item.name===name);
    if(!m)return;
    const write=teamWriter(model.save);
    node(box,"span",text);
    button(box,"Undo",()=>write("directoryEdit",teamChange(p,m,changes),"Previous assignment restored."));
    Array.from(model.list.querySelectorAll(".cellPick")).find(el=>el.getAttribute("aria-label")===label)?.focus({preventScroll:true});
  };
}
