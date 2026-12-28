function settingsDialog(title,submit,save){
  const dialog=panelFor(title);
  const form=node(dialog,"form");
  const body=node(form,"div");
  const warning=node(form,"p");
  warning.setAttribute("role","alert");
  const button=node(form,"button",submit,"primary");
  button.type="submit";
  form.onsubmit=async event=>{
    event.preventDefault();
    button.disabled=true;
    try{await save(form)}
    catch(error){warning.textContent=error.message;button.disabled=false}
  };
  return body;
}
function businessSettings(parent,plans,units,save){
  const group=node(parent,"div",undefined,"settingsArea");
  const row=node(group,"div",undefined,"pageHeading");
  const label=node(row,"div");
  node(label,"h2","Business units");
  node(label,"p","Show a business unit column and filter in Portfolio.");
  const toggle=node(node(row,"label",undefined,"unitTarget"),"input",undefined,"unitToggle");
  toggle.type="checkbox";
  toggle.setAttribute("role","switch");
  toggle.setAttribute("aria-label","Business units");
  toggle.checked=units.enabled;
  toggle.onchange=async()=>{
    toggle.disabled=true;
    try{
      await save("configureUnits",{version:units.version,enabled:toggle.checked},"Business unit settings saved.");
    }catch(error){
      toggle.checked=units.enabled;
      toggle.disabled=false;
      message(error.message,true);
    }
    root.querySelector(".unitToggle")?.focus();
  };
  if(!units.enabled){
    if(units.version)node(group,"p","Your assignments are saved while business units are off.");
    return;
  }
  function edit(unit){
    const body=settingsDialog(unit?"Rename "+unit.name:"New business unit",unit?"Save name":"Create",
      form=>save(unit?"renameUnit":"createUnit",{version:units.version,id:unit?.id,revision:unit?.revision,
        name:form.elements.unitName.value},"Business unit saved."));
    const input=node(body,"input");
    input.name="unitName";
    input.required=true;
    input.maxLength=56;
    input.setAttribute("aria-label","Business unit name");
    input.value=unit?.name||"";
    input.focus();
    input.select();
  }
  for(const unit of units.items){
    const line=node(group,"div",undefined,"unitLine");
    node(line,"strong",unit.name);
    link(line,countLabel(plans.filter(p=>p.unitId===unit.id).length,"initiative")+" →","#portfolio/unit/"+unit.id);
    button(line,"Rename",()=>edit(unit)).title="Rename "+unit.name;
  }
  button(group,"+ New business unit",()=>edit(),"newUnit");
}
function profileLinks(parent,plans,creator,save,embedded=false){
  const visible=plans.filter(p=>p.teamVisible);
  if(!visible.length)return;
  const section=embedded?parent:surface(parent,"My profile links","#my-work","My work →");
  node(section,"p","A confirmed team profile connects assignments to your sign-in. Linking does not change access.");
  for(const p of visible){
    const line=node(section,"div",undefined,"unitLine");
    link(line,p.name,planHref(p)+"#team");
    node(line,"span",p.me||"Unlinked");
    if(!creator||p.role!=="owner"){
      if(!p.me)node(line,"small","Ask the owner to link your profile.");
      continue;
    }
    const humans=p.team.filter(m=>m.type==="human");
    if(!humans.length){node(line,"small","Add a person in Team.");continue}
    button(line,p.me?"Unlink":"Link profile",()=>{
      const body=settingsDialog(p.name,p.me?"Unlink profile":"Confirm link",form=>
        save(p.me?"unlinkSelf":"linkSelf",{slug:p.slug,planRevision:p.planRevision,
          member:p.me||form.elements.person.value,linkVersion:p.linkVersion},"Profile link updated."));
      node(body,"p",p.me?"Disconnect "+p.me+" from My work?":"Select your own team profile for this initiative.");
      if(!p.me){
        const pick=node(body,"select");
        pick.name="person";
        pick.required=true;
        pick.setAttribute("aria-label","My team profile");
        pick.add(new Option("Choose a profile",""));
        for(const human of humans)pick.add(new Option(human.name,human.name));
        pick.focus();
      }
    }).title=(p.me?"Unlink ":"Link profile for ")+p.name;
  }
}
