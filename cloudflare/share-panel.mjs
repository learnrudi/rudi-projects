// Bundled with the private workspace portal. Only the owner receives the roster.
function showLink(parent,path,label){
  const box=node(parent,"div",undefined,"share");
  const input=node(box,"input");
  const base=["workspace.learnrudi.com","rudi.learnrudi.com","rudi-projects.learnrudi.com"].includes(location.hostname);
  const origin=path.startsWith("/shared/")?"https://rudi-projects.learnrudi.com":"https://workspace.learnrudi.com";
  input.value=(base?origin:location.origin)+path;
  input.readOnly=true;
  input.setAttribute("aria-label",label);
  input.onclick=()=>input.select();
  button(box,"Copy link",async()=>{
    try{await navigator.clipboard.writeText(input.value);message("Link copied. Share it with the invited person.")}
    catch{input.select();message("Copy the selected link.")}
  });
}

function guestChoices(form,choices,email,role,domain){
  const field=node(form,"fieldset",undefined,"shareTabs");
  node(field,"legend","Visible tabs");
  const list=node(field,"div");
  const checks=choices.map(({id,name})=>{
    const label=node(list,"label");
    const box=node(label,"input");
    box.type="checkbox";
    box.value=id;
    node(label,"span",name);
    return box;
  });
  const hint=node(field,"p");
  function refresh(){
    const schedule=checks.some(box=>box.checked&&["gantt","tasks"].includes(box.value));
    const visible=schedule||checks.some(box=>box.checked&&["board","calendar"].includes(box.value));
    hint.textContent=visible?(schedule&&role.value==="contributor"?"Can edit":"Can read")+
      " the full schedule, including task details and comments. Board and Calendar are read-only.":
      "The schedule is private. Select Gantt, Tasks, Board or Calendar to share it.";
    if(checks.some(box=>box.checked&&box.value==="library"))hint.textContent+=" Library includes every file.";
  }
  for(const box of checks)box.checked=box.value==="overview";
  function update(){
    field.hidden=!email.value.includes("@")||email.value.trim().toLowerCase().endsWith("@"+domain);
  }
  field.onchange=refresh;
  email.oninput=update;
  role.onchange=()=>{
    if(role.value==="contributor"&&!checks.some(box=>box.checked&&["gantt","tasks"].includes(box.value)))
      checks.find(box=>box.value==="tasks").checked=true;
    refresh();
  };
  refresh();
  update();
  return ()=>{
    update();
    if(field.hidden)return undefined;
    const selected=checks.filter(box=>box.checked).map(box=>box.value);
    if(!selected.length)throw Error("Choose at least one tab to share.");
    return selected;
  };
}

function inviteForm(slug,data){
  const form=node(root,"form",undefined,"inviteForm");
  form.addEventListener("input",()=>message(""));
  const email=node(form,"input");
  email.type="email";email.required=true;email.maxLength=254;
  email.placeholder=data.guestTabs?"name@company.com":"name@"+data.domain;
  email.setAttribute("aria-label",data.guestTabs?"Email address":"Teammate email");
  const role=node(form,"select");
  role.setAttribute("aria-label","Permission");
  for(const key of ["viewer","contributor"])node(role,"option",labels[key]).value=key;
  const selection=data.guestTabs&&guestChoices(form,data.guestTabs,email,role,data.domain);
  const send=node(form,"button","Create link","primary");
  form.onsubmit=async event=>{
    event.preventDefault();send.disabled=true;
    const recipient=email.value.trim().toLowerCase();
    try{
      const tabs=selection?selection():undefined;
      const fields={slug,email:recipient,role:role.value,tabs};
      const response=await request("invite",fields);
      if(response.savedTabs){
        const names=tabNames(data,response.savedTabs);
        if(!confirm(recipient+" already has saved permissions. Keep “"+names+"” and create a new link? You can change these tabs in Manage tab access before sharing."))return;
        await request("invite",{...fields,keepRevision:response.revision});
      }
      await members(slug,recipient);
      message("Link ready for "+recipient+". It expires in seven days. No email was sent.");
    }catch(error){message(error.message,true)}finally{send.disabled=false}
  };
}

function tabNames(data,selected){
  const titles=data.guestTabs.filter(tab=>selected.includes(tab.id)).map(tab=>tab.name);
  return titles.join(", ")||"All tabs hidden";
}

function invitationRow(slug,data,m){
  const group=node(root,"section");
  const row=node(group,"div",undefined,"row");
  const identity=node(row,"div");
  node(identity,"b",m.email);
  const pending=m.state==="pending";
  const expired=pending&&m.expires<=Date.now();
  const external=!m.email.endsWith("@"+data.domain);
  const state=expired?"Expired":pending?"Pending":"Active";
  node(identity,"p",(external?"Guest · ":"")+labels[m.role]+" · "+state);
  if(external&&data.guestTabs){
    node(identity,"p",tabNames(data,m.tabs));
  }
  button(row,pending?"Revoke":"Remove",async()=>{
    if(!confirm("Remove access for "+m.email+"?"))return;
    await request("revoke",{slug,email:m.email,code:m.code});
    await members(slug);
    message("Access removed.");
  });
  if(external&&!data.guestTabs)return;
  if(pending&&!expired)showLink(group,(external?"/shared":home)+"/join/"+m.code,"Invitation link");
  if(!pending){
    showLink(group,(external?"/shared":home)+"/plans/"+slug,"Project link");
    if(data.canEmail)button(group,"Email project link",async()=>{
      if(!confirm("Email the project link to "+m.email+"?"))return;
      const result=await request("emailLink",{slug,email:m.email,code:m.code});
      message(result.delivery==="sent"?"Project link sent to "+m.email+".":"Email not confirmed. You can copy the project link.",result.delivery!=="sent");
    });
  }
}

async function members(slug,first){
  const data=await request("members",{slug});
  heading(data.guestTabs?"Share "+data.type:"Invite team",data.guestTabs?
    "Add a guest or teammate by email. Only that address can accept the link. Access applies to this "+data.type+" only.":
    "Only a teammate at @"+data.domain+" can accept. Check tabs and files before sharing the link.");
  const links=node(root,"div",undefined,"inviteLinks");
  link(links,"← "+data.name,destination(slug));
  link(links,"Manage tab access",destination(slug)+"#permissions");
  inviteForm(slug,data);
  root.append(statusBox);
  message("");
  node(root,"h2","Invitations and members");
  if(!data.members.length)node(root,"p","Only you have access.");
  if(data.members.length)node(root,"p","Check tabs and files before sending a link.");
  for(const m of data.members.sort((a,b)=>Number(b.email===first)-Number(a.email===first)))invitationRow(slug,data,m);
}
