// This review records the disposition of existing work. The owner must
// establish each handoff first, using the destination's own permissions.
function retirementSelect(parent,title,options){
  const label=node(parent,"label",title);
  const pick=node(label,"select");
  pick.setAttribute("aria-label",title);
  for(const [value,text] of options)pick.add(new Option(text,value));
  return pick;
}

function taskDispositions(form,tasks,successor){
  if(!tasks.length)return ()=>[];
  const section=node(form,"section",undefined,"retireTasks");
  node(section,"h3","Open work · "+tasks.length);
  node(section,"p","Match transfers to tasks already in the successor. Decisions here leave the original tasks intact.");
  const bulk=retirementSelect(section,"Set all tasks",[["","Choose individually"],["Deferred","Defer all"],["Cancelled","Cancel all"]]);
  const rows=node(section,"div",undefined,"retireRows");
  const choices=tasks.map(task=>{
    const row=node(rows,"div");
    node(row,"strong",task.name);
    node(row,"small",[task.status,task.assignee,task.dependencies?task.dependencies+(task.dependencies===1?" dependency":" dependencies"):""].filter(Boolean).join(" · "));
    const choice=retirementSelect(row,"Disposition for "+task.name,
      [["","Choose disposition"],["Transferred","Transferred"],["Deferred","Deferred"],["Cancelled","Cancelled"]]);
    choice.required=true;
    const target=retirementSelect(row,"Destination for "+task.name,[]);
    const update=()=>{
      const transfer=choice.value==="Transferred";
      target.parentElement.hidden=!transfer;
      target.required=transfer;
      target.replaceChildren(new Option(successor()?"Choose an existing task":"Select a successor first",""));
      if(transfer)for(const t of successor()?.tasks??[])target.add(new Option(t.name+" · "+t.id,t.id));
    };
    choice.onchange=()=>{bulk.value="";update()};
    update();
    return {id:task.id,choice,target,update};
  });
  bulk.onchange=()=>{for(const row of choices){row.choice.value=bulk.value;row.update()}};
  return reset=>{
    if(reset)for(const row of choices)row.update();
    return choices.map(({id,choice,target})=>({id,choice:choice.value,
      ...(choice.value==="Transferred"?{target:target.value}:{})}));
  };
}

function retirementChecks(form,plan,review){
  const agents=plan.team.filter(m=>m.type==="agent").map(m=>m.name);
  const section=node(form,"section",undefined,"retireChecks");
  node(section,"h3","Before you archive");
  const checks=[
    "I checked dependencies and handoffs, including links in notes.",
    "I reviewed the team and files ("+countLabel(review.documents,"document")+")."+(agents.length?" Agents · "+agents.join(", "):""),
    "I checked schedules, external automations and workflows ("+review.workflows+").",
    "I checked local directories, repositories and chats for active use."
  ];
  for(const text of checks){
    const label=node(section,"label");
    const box=node(label,"input");
    box.type="checkbox";
    box.required=true;
    node(label,"span",text);
  }
}

function retirementForm(dialog,plan,plans,review,save){
  const byId=new Map(plan.tasks.map(task=>[task.id,task]));
  const tasks=review.tasks.map(row=>({...byId.get(row.id),...row}));
  if(review.running||review.dependent||tasks.some(t=>!t.name)){
    if(review.running)node(dialog,"p","Finish or resolve open Operation runs before retiring.");
    if(review.dependent)node(dialog,"p","Other open tasks depend on this initiative. Review their prerequisites before retiring.");
    if(tasks.some(t=>!t.name))node(dialog,"p","Reload and check access to the full task list.");
    return;
  }
  const form=node(dialog,"form");
  const options=["Consolidated","Superseded","Duplicate","Abandoned"];
  if(!tasks.length)options.unshift("Completed");
  const reason=retirementSelect(form,"Reason",[["","Choose a reason"],...options.map(v=>[v,v])]);
  reason.required=true;
  const candidates=plans.filter(p=>p.slug!==plan.slug&&p.role==="owner"&&p.status&&p.status!=="Archived"&&p.planRevision);
  const next=retirementSelect(form,"Successor",[["","No successor"],...candidates.map(p=>[p.slug,planLabel(p)])]);
  const selected=()=>candidates.find(p=>p.slug===next.value);
  reason.onchange=()=>{next.required=["Consolidated","Superseded","Duplicate"].includes(reason.value)};
  const read=taskDispositions(form,tasks,selected);
  next.onchange=()=>read(true);
  retirementChecks(form,plan,review);
  const actions=node(form,"div",undefined,"viewActions");
  button(actions,"Cancel",()=>dialog.close());
  const preview=node(actions,"button","Preview retirement","primary");
  preview.type="submit";
  form.onsubmit=event=>{
    event.preventDefault();
    const target=selected();
    const fields={slug:plan.slug,planRevision:plan.planRevision,reason:reason.value,checked:true,
      successor:target?{slug:target.slug,revision:target.planRevision}:null,decisions:read()};
    form.hidden=true;
    retirementPreview(dialog,form,fields,tasks,target,plan,save);
  };
  reason.focus();
}

function retirementPreview(dialog,form,fields,tasks,target,plan,save){
  const section=node(dialog,"section",undefined,"retirePreview");
  node(section,"h3","Review retirement");
  node(section,"p",fields.reason+(target?" · Successor is "+target.name:" · No successor"));
  const list=node(section,"ul");
  const names=new Map(target?.tasks.map(t=>[t.id,t.name]));
  for(const [index,d] of fields.decisions.entries())
    node(list,"li",tasks[index].name+" · "+d.choice+(d.target?" → "+names.get(d.target):""));
  node(section,"p","This initiative will leave Current. Its history, access, files and tasks stay intact. No data moves and no external jobs stop. Use Archived to restore it.");
  if(plan.type==="role")node(section,"p","Workspace will stop offering this Operation for new runs.");
  const error=node(section,"p");
  error.setAttribute("role","alert");
  const actions=node(section,"div",undefined,"viewActions");
  const back=button(actions,"Back",()=>{
    section.remove();
    form.hidden=false;
    form.querySelector("button[type=submit]").focus();
  });
  const close=dialog.querySelector(".blockTop button");
  button(actions,"Confirm retirement",async()=>{
    back.disabled=close.disabled=true;
    dialog.oncancel=e=>e.preventDefault();
    try{
      await save("retireInitiative",fields,plan.name+" · Archived");
      dialog.close();
      const view=root.querySelector(".viewPicker");
      (view?.getClientRects().length?view:root.querySelector(".statusFilter select"))?.focus();
    }catch(e){
      error.textContent=e.message;
      back.disabled=close.disabled=false;
      dialog.oncancel=null;
    }
  },"primary");
  dialog.scrollTop=0;
  back.focus({preventScroll:true});
}

async function retireInitiative(plan,plans,save){
  const dialog=panelFor("Retire initiative");
  dialog.classList.add("retirementSheet");
  node(dialog,"strong",plan.name,"retireName");
  const hint=node(dialog,"p","Checking tasks, dependencies and runs…");
  try{
    const review=await request("reviewRetirement",{slug:plan.slug,planRevision:plan.planRevision});
    if(!dialog.open)return;
    hint.remove();
    retirementForm(dialog,plan,plans,review,save);
  }catch(error){
    hint.setAttribute("role","alert");
    hint.textContent=error.message;
  }
}
