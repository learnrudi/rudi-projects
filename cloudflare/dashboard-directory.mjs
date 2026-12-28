// Reuse an identity, never a source initiative's role or permissions.
function directoryTools(parent,plans,units,save,drawTeam){
  const writable=plans.filter(p=>p.role==="owner"&&p.planUuid&&p.planRevision&&!p.original&&!p.clientId);
  const bar=node(parent,"div",undefined,"actions");
  bar.hidden=!units?.enabled;
  if(units?.enabled){
    const unit=node(bar,"select");
    unit.setAttribute("aria-label","Team by business unit");
    unit.add(new Option("All business units",""));
    for(const item of units.items)unit.add(new Option(item.name,item.id));
    unit.add(new Option("Unassigned","unassigned"));
    unit.onchange=()=>render(unit.value);
  }
  const area=node(parent,"div");
  function render(value){
    area.replaceChildren();
    const visible=value?plans.filter(p=>(p.unitId||"unassigned")===value):plans;
    drawTeam(area,visible);
    for(const add of area.querySelectorAll("[data-add-profile]")){
      const person=visible.flatMap(p=>p.members).find(m=>m.profileId===add.dataset.addProfile);
      add.hidden=!destinationsFor(person).length;
    }
  }
  function destinationsFor(person){
    return writable.filter(p=>!p.members.some(m=>m.profileId===person.profileId||
      m.name.toLowerCase()===person.directoryName.toLowerCase()));
  }
  function assign(person){
    const dialog=panelFor("Add "+person.directoryName+" to an initiative");
    const form=node(dialog,"form",undefined,"personalCard");
    const ai=person.type==="agent";
    node(form,"p","Choose a role for this initiative. No access changes, invitations or agent runs.");
    const destinations=destinationsFor(person);
    if(!destinations.length)return node(form,"p","No other writable initiatives are available.");
    const pick=node(node(form,"label","Initiative"),"select");
    pick.required=true;
    pick.setAttribute("aria-label","Initiative");
    pick.add(new Option("Choose an initiative",""));
    for(const p of destinations)pick.add(new Option(p.name,p.planUuid));
    const role=node(node(form,"label","Role on this initiative"),"input");
    role.maxLength=120;
    role.required=true;
    const supervisor=ai?node(node(form,"label","Human supervisor"),"select"):null;
    if(ai){supervisor.required=true;supervisor.setAttribute("aria-label","Human supervisor")}
    const status=node(form,"p");
    status.setAttribute("role","status");
    const submit=node(form,"button","Add to initiative","primary");
    submit.type="submit";
    const destination=()=>destinations.find(p=>p.planUuid===pick.value);
    function update(){
      const p=destination();
      status.textContent="";
      if(ai){
        supervisor.replaceChildren(new Option("Choose a supervisor",""));
        for(const m of p?.members??[])if(m.type==="human")supervisor.add(new Option(m.name,m.name));
        if(p&&supervisor.options.length===1)status.textContent="Add a human to this initiative first.";
      }
      submit.disabled=!p||!!status.textContent;
    }
    pick.onchange=update;
    update();
    let last,key;
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled)return;
      const p=destination();
      const member={name:person.directoryName,type:person.type,role:role.value.trim()};
      if(!member.role){status.textContent="Enter a role.";return}
      if(ai)member.supervisor=supervisor.value;
      const data={id:p.planUuid,revision:p.planRevision,profileId:person.profileId,member};
      const signature=JSON.stringify(data);
      if(signature!==last){key=crypto.randomUUID();last=signature}
      for(const el of form.elements)el.disabled=true;
      try{
        await save("directoryAssign",{...data,requestId:key},member.name+" added to "+p.name+".");
      }catch(error){
        status.textContent=error.message;
        for(const el of form.elements)el.disabled=false;
      }
    };
  }
  render("");
  area.addEventListener("click",event=>{
    const target=event.target.closest("[data-add-profile]");
    if(!target)return;
    const person=plans.flatMap(p=>p.members).find(m=>m.profileId===target.dataset.addProfile);
    if(person)assign(person);
  });
}
