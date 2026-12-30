// Only the base owner dashboard receives the directory vocabulary. Team roles
// describe work. Permission and personal profile controls stay separate.
function teamCatalog(saved=[]){
  const roles=["Owner","Project lead","Program lead","Contributor","Reviewer","Approver",
    "Designer","QA reviewer","Researcher","Writer","Coordinator"];
  const groups=["Leadership","Delivery","Creative","Operations","Partnerships","Research"];
  for(const {kind,name} of saved){
    const list=kind==="role"?roles:groups;
    if(!list.some(item=>item.toLowerCase()===name.toLowerCase()))list.push(name);
  }
  return {roles,groups};
}

function settingsSections(parent,{plans,sample,organization,units,teamSettings,clients,creator,save,id,value,email}){
  const area=node(parent,"div",undefined,"workspaceSettings");
  if(teamSettings)teamVocabulary(area,plans,teamSettings,id==="team"?value||"roles":null,save);
  if(units)businessSettings(area,plans,units,save);
  if(creator&&organization)relationshipSettings(area);
  const profile=surface(area,"My profile","#my-work","My work →");
  const row=node(profile,"div",undefined,"unitLine");
  node(row,"strong",email);
  button(row,"Edit my profile",()=>document.querySelector("#openProfile").click());
  if(plans.some(p=>p.teamVisible)){
    const details=node(profile,"details",undefined,"ownLinks");
    node(details,"summary","My profile links");
    details.open=id==="profile";
    profileLinks(details,plans,creator,async(...args)=>{
      await save(...args);
      const open=parent.querySelector(".ownLinks");
      if(open)open.open=true;
    },true);
  }
  const access=node(area,"div",undefined,"accountAccess");
  if(sample)sampleAccess(access,plans);
  if(creator)peopleSettings(access,plans);
  if(creator&&organization)button(node(access,"div",undefined,"unitLine"),"Organization sign-ins",showOrganizationSignins);
  workspaceAccess(access,plans,creator,true);
  if(clients)link(access,"Manage existing client labels","#clients","legacyFiling");
  const jump=id==="units"?area.querySelector(".settingsArea"):id==="profile"?profile:id==="access"?access:null;
  if(jump)requestAnimationFrame(()=>{if(jump.isConnected)jump.scrollIntoView({block:"start"})});
}

async function relationshipSettings(parent){
  const group=node(parent,"div",undefined,"settingsArea");
  group.hidden=true;
  try{
    const response=await fetch("/workspace/relationships/capabilities",{credentials:"same-origin",cache:"no-store"});
    if([401,403,404].includes(response.status))return group.remove();
    if(!response.ok)throw Error("Unavailable");
    const status=await response.json();
    if(!parent.isConnected)return;
    node(group,"h2","Relationships");
    if(!status.schemaReady){
      node(group,"p","Setup on hold. The database schema has not been verified.");
    }else{
      const state=status.enabled?"Relationships on. Opportunities "+(status.opportunitiesEnabled?"on.":"off."):"Relationships off.";
      node(group,"p","Database ready. "+state);
    }
  }catch{
    node(group,"h2","Relationships");
    node(group,"p","Could not verify database status. Reopen Settings to retry.");
  }
  group.hidden=false;
}

function teamVocabulary(parent,plans,catalog,expanded,save){
  const block=surface(parent,"Roles & groups","#team","View team →");
  for(const [kind,heading,items] of [["role","Roles",catalog.roles],["group","Groups",catalog.groups]]){
    const section=node(block,"details",undefined,"labelChoices");
    const top=node(section,"summary");
    node(top,"strong",heading);
    node(top,"span",items.length+" available");
    node(top,"span","Manage","manageLabels");
    section.dataset.kind=kind;
    section.open=expanded===kind+"s";
    section.ontoggle=()=>{
      const action=section.querySelector(".manageLabels");
      action.textContent=section.open?"Close":"Manage";
      if(section.open)for(const other of block.querySelectorAll("details.labelChoices"))
        if(other!==section)other.open=false;
    };
    choiceMenu(section,plans,kind,items,save);
  }
}

function choiceMenu(block,plans,kind,labels,save){
  const group=kind==="group";
  node(block,"p",group?"Groups organize teammates within an initiative. Business units organize initiatives.":
    "Choose a short role for each initiative. Keep details in Responsibilities. Roles leave access unchanged.");
  const used=new Map();
  for(const {members} of plans)for(const person of members){
    const label=group?person.teamGroup:person.role;
    if(label)used.set(label,(used.get(label)??0)+1);
  }
  const names=new Set([...labels,...used.keys()]);
  const form=node(block,"form",undefined,"choiceForm");
  const input=node(form,"input");
  input.required=true;
  input.maxLength=60;
  input.placeholder="New "+kind+" name";
  input.setAttribute("aria-label",input.placeholder);
  const submit=node(form,"button","+ Add "+kind);
  submit.type="submit";
  const error=node(block,"div",undefined,"choiceError");
  error.setAttribute("role","alert");
  const normalize=name=>name.normalize("NFKC").toLowerCase();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const name=input.value.trim().replace(/\s+/g," ");
    if(!name||Array.from(names).some(old=>normalize(old)===normalize(name))){
      error.textContent=name?"That "+kind+" already exists.":"Enter a "+kind+" name.";
      input.focus();
      return;
    }
    input.disabled=submit.disabled=true;
    try{
      await save("directoryChoice",{kind,name},name+" added to the "+kind+" menu.");
      const current=root.querySelector('.labelChoices[data-kind="'+kind+'"]');
      if(current){
        for(const other of root.querySelectorAll(".labelChoices"))other.open=other===current;
        current.querySelector("input").focus();
      }
    }
    catch(failure){
      error.textContent=failure.message;
      input.disabled=submit.disabled=false;
      input.focus();
    }
  };
  function row(parent,label){
    const line=node(parent,"div",undefined,"unitLine");
    node(line,"strong",label);
    const count=used.get(label);
    if(count)link(line,countLabel(count,"assignment")+" →","#team/"+kind+"/"+encodeURIComponent(label));
    else node(line,"span","Available");
  }
  for(const label of labels)row(block,label);
  const legacy=[...used.keys()].filter(name=>!labels.includes(name));
  if(!legacy.length)return;
  const more=node(block,"details",undefined,"otherChoices");
  node(more,"summary",countLabel(legacy.length,"other "+kind)+" in use");
  for(const label of legacy)row(more,label);
}

async function showOrganizationSignins(){
  const panel=panelFor("Organization sign-ins");
  node(panel,"p","An address here can have separate permissions on each initiative. Saving an address grants no access.");
  button(panel,"Add organization sign-in",()=>{
    panel.close();
    newOrganizationSignin(home+"/api");
  });
  const list=node(panel,"div","Loading sign-ins…");
  try{
    const rows=await request("organizationSignins");
    list.replaceChildren();
    for(const {email,enabled} of rows)node(list,"p",email+(enabled?"":" · Suspended"));
  }catch{list.textContent="Sign-ins unavailable. Refresh to check your access."}
}

// The sandbox offers the same read-only previews without an account mutation.
function sampleAccess(parent,plans){
  const box=surface(parent,"Preview as");
  const row=node(box,"div",undefined,"unitLine");
  const select=node(row,"select",undefined,"peopleSelect");
  select.setAttribute("aria-label","Preview as");
  for(const [label,id] of [["Manager","1"],["Viewer · Gantt only","2"],["Contributor","3"]])select.add(new Option(label,id));
  node(row,"span","Sample accounts only. Previews are read only.");
  const list=node(box,"div");
  select.onchange=()=>{
    list.replaceChildren();
    for(const plan of plans){
      const item=node(list,"div",undefined,"unitLine");
      node(item,"strong",plan.name);
      const path=planHref(plan);
      link(item,"Preview",path+"/preview/"+select.value);
      link(item,"Choose tabs",path+"#permissions");
    }
  };
  select.onchange();
}
