// Owner-only controls. Pick both the existing sign-in and assignment explicitly.
// The server reconstructs the reviewed fields against the same project revision.
function grantSelect(parent,label,options){
  const field=node(parent,"label",label);
  const pick=node(field,"select",undefined,"peopleSelect");
  pick.setAttribute("aria-label",label);
  pick.add(new Option("Choose…",""));
  for(const [name,value] of options)pick.add(new Option(name,value));
  return pick;
}

function reviewFields(parent,{review,meetings},member){
  const details=node(parent,"details");
  const team=review.workspace.team;
  node(details,"summary","Review shared fields · "+countLabel(team.length,"team member")+
    " · "+countLabel(review.rows.length+meetings.length,"schedule item"));
  node(details,"p",review.title+" · "+review.period);
  details.open=true;
  const picks=[];
  function option(parent,text,required=false){
    const label=node(parent,"label",undefined,"shareField");
    const pick=node(label,"input");
    pick.type="checkbox";
    pick.checked=pick.disabled=required;
    node(label,"span",text);
    return pick;
  }
  const all=option(details,"Include all listed items");
  const list=node(details,"ul");
  const add=(text,required)=>picks.push(option(node(list,"li"),text,required));
  for(const person of team)add([person.name,person.role].filter(Boolean).join(" · "),person.name===member);
  for(const item of review.rows)add([review.groups[item.group],item.title].filter(Boolean).join(" · "));
  for(const item of meetings)add("Meeting · "+item.title);
  all.onchange=()=>{for(const pick of picks)if(!pick.disabled)pick.checked=all.checked};
  list.onchange=()=>{all.checked=picks.every(pick=>pick.checked)};
  return ()=>picks.map(pick=>pick.checked?"1":"0").join("");
}

const grantTitles={overview:"Overview",team:"Team",gantt:"Gantt",tasks:"Tasks",library:"Library"};
function tabSelection(panel,record,viewer){
  function group(title){
    const box=node(panel,"fieldset");
    node(box,"legend",title);
    return box;
  }
  function check(parent,title,checked){
    const label=node(parent,"label",undefined,"shareField");
    const input=node(label,"input");
    input.type="checkbox";
    input.checked=checked;
    node(label,"span",title);
    return input;
  }
  const tabs=group("View-only tabs");
  const choices=Object.entries(grantTitles).map(([key,title])=>[key,check(tabs,title,viewer.tabs.includes(key))]);
  const documents=group("Approved PDFs");
  node(documents,"p",record.files.length?"Only checked files are shared. Hiding Library clears these approvals when saved.":"No PDFs available to share.");
  const files=record.files.map(({id,title})=>[id,check(documents,title,viewer.files.includes(id))]);
  const selected=items=>items.filter(([,input])=>input.checked).map(([id])=>id);
  tabs.onchange=()=>{documents.hidden=!selected(choices).includes("library")};
  tabs.onchange();
  return ()=>({tabs:selected(choices),files:documents.hidden?[]:selected(files)});
}

function confirmInitiative(path,record,viewer,member,action="grant"){
  const remove=action==="remove",edit=action==="update";
  const panel=panelFor(remove?"Remove access":edit?"Edit view-only tabs":"Confirm view-only access");
  panel.classList.add("initiativeAccess");
  node(panel,"p",member+" · "+viewer.email);
  node(panel,"strong",record.snapshot.review.title);
  let selection=()=>null,choices=()=>({});
  if(remove)node(panel,"p","Access to other initiatives will stay the same.");
  else{
    node(panel,"p",edit?"Previously approved people and schedule items stay the same. Hide all tabs to block this initiative.":
      "Choose the tabs and items to share. Dates and status stay current. Private notes and future additions stay hidden.");
    choices=tabSelection(panel,record,viewer);
    if(!edit)selection=reviewFields(panel,record.snapshot,member);
  }
  node(panel,"p","No invitation will be sent.");
  const status=node(panel,"p");
  status.setAttribute("role","alert");
  button(panel,remove?"Remove view-only access":edit?"Save tabs":"Grant view-only access",async()=>{
    const {id,email,revision,version}=viewer;
    const body={id,email,revision,version,member,selection:selection(),projectRevision:record.revision,action,...choices()};
    if(action==="grant"&&!body.tabs.length){status.textContent="Choose at least one tab.";return}
    try{
      const saved=await fetch(path,{...sameOriginPost,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!saved.ok||!(await saved.json()).changed)throw Error();
      location.reload();
    }catch{status.textContent="Could not confirm the change. Refresh and review access again."}
  },"primary");
}

function showRecipients(parent,path,record){
  const select=grantSelect(parent,"Approved sign-in",record.viewers.map(v=>[[v.member,v.email].filter(Boolean).join(" · "),v.id]));
  const controls=node(parent,"div");
  select.onchange=()=>{
    controls.replaceChildren();
    const viewer=record.viewers.find(v=>String(v.id)===select.value);
    if(!viewer)return;
    const preview=link(controls,"Preview saved workspace","/projects/workspace/viewers/"+viewer.id);
    preview.target="_blank";
    preview.rel="noopener";
    if(viewer.version){
      const names=viewer.tabs.map(key=>grantTitles[key]).join(", ");
      node(controls,"p",viewer.assigned+" · "+(names?"View only · "+names:"All tabs hidden"));
      button(controls,"Edit tabs",()=>confirmInitiative(path,record,viewer,viewer.assigned,"update"));
      button(controls,"Review removal",()=>confirmInitiative(path,record,viewer,viewer.assigned,"remove"));
      return;
    }
    const member=grantSelect(controls,"Team member on this initiative",record.people.map(name=>[name,name]));
    const review=button(controls,"Review access",()=>confirmInitiative(path,record,viewer,member.value));
    review.disabled=true;
    member.onchange=()=>{review.disabled=!member.value};
  };
}

function newOrganizationSignin(){
  const panel=panelFor("Add organization sign-in");
  node(panel,"p","This saves an email address only. Choose an initiative and review access separately. No invitation will be sent.");
  const field=node(node(panel,"label","Sign-in email"),"input");
  field.type="email";
  field.required=true;
  field.autocomplete="off";
  const status=node(panel,"p");
  status.setAttribute("role","alert");
  const save=button(panel,"Save sign-in",async()=>{
    if(!field.reportValidity())return;
    save.disabled=true;
    try{
      const body=JSON.stringify({action:"addSignin",email:field.value});
      const response=await fetch("/projects/workspace/profile",{...sameOriginPost,headers:{"Content-Type":"application/json"},body});
      if(response.status===409){status.textContent="That sign-in already exists. Select it under initiative access.";return}
      if(!response.ok||!(await response.json()).id)throw Error();
      location.reload();
    }catch{status.textContent="Could not confirm the sign-in. Check the address and refresh."}
    finally{save.disabled=false}
  },"primary");
  field.focus();
}

function initiativeSettings(){
  if(!data.manageSlug||!data.organization&&data.plans.length<2||location.hash!=="#settings"||root.querySelector(".initiativeAccess"))return;
  const plans=data.plans.filter(p=>p.slug!==data.manageSlug&&p.role==="owner");
  if(!plans.length)return;
  const box=surface(root,data.organization?"Organization sign-ins and initiative access":"Additional initiative access");
  box.classList.add("initiativeAccess");
  root.querySelector(".workBlock").after(box);
  if(data.organization){
    node(box,"p","A sign-in belongs to this organization. Choose what each person can view on each initiative. People with access to two or more see their own Portfolio.");
    button(box,"Add organization sign-in",newOrganizationSignin);
  }else node(box,"p","Give an approved sign-in view-only access to another initiative. People with two or more initiatives see their own Portfolio.");
  const select=grantSelect(box,"Additional initiative",plans.map(p=>[p.name,p.slug]));
  const result=node(box,"div");
  let requestId=0;
  select.onchange=async()=>{
    const id=++requestId;
    result.replaceChildren();
    if(!select.value)return;
    const path="/projects/workspace/access/"+select.value;
    result.textContent="Checking access…";
    try{
      const response=await fetch(path,{mode:"same-origin",redirect:"error",cache:"no-store"});
      if(!response.ok)throw Error();
      const record=await response.json();
      if(requestId!==id||!box.isConnected)return;
      result.replaceChildren();
      showRecipients(result,path,record);
    }catch{if(requestId===id)result.textContent="Refresh to check access again."}
  };
}
