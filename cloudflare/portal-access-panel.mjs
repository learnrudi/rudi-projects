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

function confirmInitiative(path,record,viewer,member){
  const remove=!!viewer.version;
  const panel=panelFor(remove?"Remove access":"Confirm view-only access");
  panel.classList.add("initiativeAccess");
  node(panel,"p",member+" · "+viewer.email);
  node(panel,"strong",record.snapshot.review.title);
  let selection=()=>null;
  if(remove)node(panel,"p","Access to other initiatives will stay the same.");
  else{
    node(panel,"p","Shares Overview, Team, Gantt and Tasks. Dates, status and dependencies will stay current. Files, private notes and future additions stay hidden.");
    selection=reviewFields(panel,record.snapshot,member);
  }
  node(panel,"p","No invitation will be sent.");
  const status=node(panel,"p");
  status.setAttribute("role","alert");
  button(panel,remove?"Remove view-only access":"Grant view-only access",async()=>{
    const {id,email,revision,version}=viewer;
    const body={id,email,revision,version,member,selection:selection(),projectRevision:record.revision,action:remove?"remove":"grant"};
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
      node(controls,"p",viewer.assigned+" · View only · Overview, Team, Gantt, Tasks");
      button(controls,"Review removal",()=>confirmInitiative(path,record,viewer,viewer.assigned));
      return;
    }
    const member=grantSelect(controls,"Team member on this initiative",record.people.map(name=>[name,name]));
    const review=button(controls,"Review access",()=>confirmInitiative(path,record,viewer,member.value));
    review.disabled=true;
    member.onchange=()=>{review.disabled=!member.value};
  };
}

function initiativeSettings(){
  if(!data.manageSlug||data.plans.length<2||location.hash!=="#settings"||root.querySelector(".initiativeAccess"))return;
  const plans=data.plans.filter(p=>p.slug!==data.manageSlug&&p.role==="owner");
  const box=surface(root,"Additional initiative access");
  box.classList.add("initiativeAccess");
  root.querySelector(".workBlock").after(box);
  node(box,"p","Give an approved sign-in view-only access to another initiative. People with two or more initiatives see their own Portfolio.");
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
