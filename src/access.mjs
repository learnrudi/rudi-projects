const projectRoles={owner:"Project owner",contributor:"Contributor",viewer:"View only"};
const accessLabel=member=>projectRoles[member.access?.role]??"No profile";
const accessHint="These profiles are saved with this editable copy. Only a signed-in host enforces permissions.";
function projectAccessSettings(){
  showPanel(plan.name,"Project settings",cloudflareProject?"Team profiles are previews. Only Cloudflare Access and server membership can grant sign-in.":accessHint,palette[0][0]);
  const links=add(content,"div","controls");
  action(links,"Dates & brief",()=>showProject());
  action(links,"Customize tabs",customizeTabs);
  action(links,"Branding",workspaceSettings);
  if(plan.type==="project")action(links,"Task Manager",openManager);
  add(content,"h3","","Team access");
  const people=plan.team.filter(m=>m.type==="human");
  if(!people.length)add(content,"p","helper","Add a human to configure project access.");
  for(const person of people){
    const row=add(content,"div","accessRow");
    const label=add(row,"span");
    add(label,"b","",person.name);
    add(label,"small","",accessLabel(person));
    if(person.access){
      const preview=action(row,"Preview",()=>startPreview(person));
      preview.setAttribute("aria-label","Preview as "+person.name);
    }
    const control=action(row,"Permissions",()=>memberSettings(person));
    control.setAttribute("aria-label","Permissions for "+person.name);
  }
  action(content,"Add human",()=>showMember(null,"human"));
}
function memberSettings(person){
  showPanel("Project settings",person.name,accessHint,palette[0][0]);
  const {form,field,finish}=editor();
  const role=field("Project role","select",person.access?.role??"viewer",{choices:Object.entries(projectRoles),wide:true});
  const grid=add(form,"div","accessGrid");
  const choices=new Map();
  function populate(saved){
    grid.replaceChildren();
    choices.clear();
    for(const id of [...coreViews,...optionalTabs().map(tab=>tab.id)]){
      const key=id==="list"?"tasks":id;
      const title=get(id+"Tab").textContent;
      const line=add(grid,"label","accessRow");
      add(line,"span","",title);
      const menu=add(line,"select");
      menu.setAttribute("aria-label",title);
      const owner=role.value==="owner";
      if(!owner){
        add(menu,"option","","Hidden").value="hidden";
        add(menu,"option","","View only").value="view";
      }
      if(role.value!=="viewer")add(menu,"option","","Edit").value="edit";
      menu.disabled=owner;
      const write=owner||role.value==="contributor"&&!["team","overview","analytics"].includes(key);
      menu.value=saved?.[key]??(write?"edit":"view");
      choices.set(key,menu);
    }
  }
  populate(person.access?.tabs);
  role.onchange=()=>populate();
  finish("Save profile",()=>{
    const tabs=Object.fromEntries([...choices].map(([key,menu])=>[key,menu.value]));
    const access={role:role.value,tabs};
    commit(putMember(plan,{...person,access},person.name));
  },"Changing a role resets that member’s tab permissions. Hidden workspace tabs stay hidden.");
}
get("accessSettings").onclick=projectAccessSettings;

// Simulated access never changes the source plan or calls its write transport.
let previewSession=null;
function tabLevel(key){
  if(!previewSession||previewSession.access.role==="owner")return "edit";
  if(previewSession.hosted)return previewSession.access.role==="contributor"&&["gantt","list"].includes(key)?"edit":"view";
  return previewSession.access.tabs[key==="list"?"tasks":key]??"hidden";
}
function startPreview(person){
  const original=plan;
  const before=section;
  const {textContent, className}=get("storageNote");
  previewSession={access:person.access};
  plan=structuredClone(original);
  if(!viewKeys().length){
    previewSession=null;
    plan=original;
    add(content,"p","helper","No visible tabs for "+person.name+".");
    return;
  }
  panel.close();
  get("notice").hidden=true;
  const exit=action(get("accessSettings").parentNode,"Exit preview",()=>{
    exit.remove();
    previewSession=null;
    plan=original;
    section=before;
    get("storageNote").className=className;
    get("storageNote").textContent=textContent;
    render();
  },"exitPreview");
  storageMessage("Preview as "+person.name+" · Changes are discarded when you exit.");
  render();
}
function previewTask(t){
  showPanel(t.group,t.name,rangeLabel(t),palette[0][0],t.id);
  add(content,"p","",t.status+" · "+(t.assignee||"Unassigned"));
  if(t.notes)add(content,"p","reviewText",t.notes);
  for(const entry of t.comments??[]){
    add(content,"small","",new Date(entry.at).toLocaleString());
    add(content,"p","reviewText",entry.text);
  }
}
