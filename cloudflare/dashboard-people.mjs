// Private, account-scoped fields. Never prefill a team member or create a grant.
async function portraitData(file){
  if(file.size>4194304||!["image/jpeg","image/png","image/webp"].includes(file.type))
    throw Error("Choose a JPG, PNG or WebP up to 4 MB.");
  const image=await createImageBitmap(file);
  try{
    const canvas=document.createElement("canvas");
    canvas.width=canvas.height=192;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="white";
    ctx.fillRect(0,0,192,192);
    const side=Math.min(image.width,image.height);
    ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,192,192);
    return canvas.toDataURL("image/jpeg",.82);
  }finally{image.close()}
}
function enablePersonalCard(){
  const dialog=document.querySelector("#profileDialog");
  const area=node(dialog,"div",undefined,"profileArea");
  dialog.querySelector("button").before(area);
  const open=document.querySelector("#openProfile");
  let attempt=0;
  open.addEventListener("click",async()=>{
    const ticket=++attempt;
    area.textContent="Loading profile…";
    try{
      const card=await request("profile");
      if(ticket===attempt&&dialog.open)editCard(area,card);
    }catch(error){if(ticket===attempt)area.textContent=error.message}
  });
}
function editCard(area,card){
  area.replaceChildren();
  const form=node(area,"form",undefined,"personalCard");
  const photo=node(form,"img");
  photo.alt="Profile photo";
  function setPhoto(src){
    photo.hidden=!src;
    if(src)photo.src=src;
    else photo.removeAttribute("src");
  }
  setPhoto(card.photo);
  function field(label,type,value,max){
    const row=node(form,"label",label);
    const input=node(row,"input");
    input.type=type;
    if(max){input.maxLength=max;input.value=value}
    return input;
  }
  const name=field("Display name","text",card.name,100);
  name.required=true;
  const title=field("Job title","text",card.title,120);
  const file=field("Photo","file");
  file.accept="image/jpeg,image/png,image/webp";
  const remove=button(form,"Remove photo",()=>{setPhoto("");file.value="";remove.hidden=true});
  remove.hidden=!card.photo;
  node(form,"p","Only you can see these details. Your team roles and sign-in stay the same.");
  const status=node(form,"div");
  status.setAttribute("role","status");
  const submit=node(form,"button","Save profile","primary");
  submit.type="submit";
  file.onchange=async()=>{
    if(!file.files.length)return;
    submit.disabled=file.disabled=remove.disabled=true;
    try{
      setPhoto(await portraitData(file.files[0]));
      remove.hidden=false;
      status.textContent="";
    }catch{file.value="";status.textContent="Choose a valid JPG, PNG or WebP up to 4 MB."}
    finally{submit.disabled=file.disabled=remove.disabled=false}
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(submit.disabled)return;
    const values={name:name.value.trim(),title:title.value.trim(),photo:photo.getAttribute("src")||"",version:card.version};
    for(const control of form.elements)control.disabled=true;
    try{
      const result=await request("saveProfile",values);
      card.version=result.version;
      name.value=values.name;
      title.value=values.title;
      status.textContent="Profile saved.";
    }catch(error){status.textContent=error.message}
    finally{for(const control of form.elements)control.disabled=false}
  };
}

// Read current access on demand from the same owner-only endpoint as Team.
function peopleSettings(parent,plans,reviewedSlug){
  const managed=plans.filter(p=>p.role==="owner"&&!p.original&&(!reviewedSlug||p.slug===reviewedSlug));
  if(!managed.length)return;
  const box=surface(parent,"People & permissions","#team","View team →");
  node(box,"p",reviewedSlug?"Review access for the approved initiative. Use Team to manage people.":"Choose an initiative to invite someone or review access. Each initiative has its own permissions.");
  const select=node(box,"select",undefined,"peopleSelect");
  select.setAttribute("aria-label","Manage people for");
  select.add(new Option("Choose an initiative",""));
  for(const plan of managed)select.add(new Option(planLabel(plan),plan.slug));
  const result=node(box,"div");
  let serial=0;
  select.onchange=async()=>{
    const ticket=++serial;
    result.replaceChildren();
    const p=managed.find(item=>item.slug===select.value);
    if(!p)return;
    const actions=node(result,"div",undefined,"peopleActions");
    if(!reviewedSlug)link(actions,"Invite someone",home+"/members/"+p.slug,"primary");
    link(actions,"Manage permissions",planHref(p)+"#permissions");
    link(actions,"Open Team",planHref(p)+"#team");
    link(actions,"Branding",planHref(p)+"#branding");
    const status=node(result,"p","Checking access…");
    status.setAttribute("role","status");
    try{
      const response=await fetch(planHref(p)+"/permissions",{mode:"same-origin",redirect:"error",cache:"no-store"});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(ticket!==serial||!box.isConnected)return;
      if(data.projectRevision!==p.planRevision&&p.teamVisible)throw Error();
      status.textContent="You have full owner access. "+countLabel(data.viewers.length,"additional sign-in")+".";
      for(const entry of data.viewers){
        const row=node(result,"div",undefined,"accessPerson");
        node(row,"strong",entry.member?entry.member+" · "+entry.email:entry.email);
        const tabs=entry.tabs.map(id=>id[0].toUpperCase()+id.slice(1));
        node(row,"span",(entry.pending?"Pending · ":"")+(labels[entry.role]||"Member")+" · "+(tabs.join(", ")||"All tabs hidden"));
      }
    }catch{status.textContent="Access unavailable. Refresh this workspace to check permissions again."}
  };
}

function newOrganizationSignin(endpoint){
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
      const response=await fetch(endpoint,{...sameOriginPost,headers:{"Content-Type":"application/json"},body});
      if(response.status===409){status.textContent="That sign-in already exists. Select it under initiative access.";return}
      if(!response.ok||!(await response.json()).id)throw Error();
      location.reload();
    }catch{status.textContent="Could not confirm the sign-in. Check the address and refresh."}
    finally{save.disabled=false}
  },"primary");
  field.focus();
}
