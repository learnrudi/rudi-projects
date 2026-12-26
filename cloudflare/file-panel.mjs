// Only the online owner gets this control. Tokens live in the open dialog only.
async function openFileLinks(){
  showPanel("Library","Share files","Anyone with the link can download these files without signing in. Only share material you’re comfortable having forwarded.",palette[0][0]);
  const {form,field}=editor();
  form.classList.add("filePanel");
  form.onsubmit=event=>event.preventDefault();
  const status=form.querySelector(".editInfo");
  status.textContent="Checking saved files…";
  const endpoint=location.pathname+"/file-links";
  const options={redirect:"error",mode:"same-origin",cache:"no-store"};
  const changes="The saved plan has changed. Save a copy of any unsaved edits, then reload.";
  async function request(body){
    const response=await fetch(endpoint,body?{...sameOriginPost,cache:"no-store",
      headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:options);
    if(response.status===409)throw Error(changes);
    if(!response.ok)throw Error("Unavailable");
    return response.json();
  }
  const report=error=>{
    status.textContent=error.message===changes?changes:"Couldn’t confirm the change. Reopen Share files to check active links.";
  };
  let saved;
  try{
    await pending;
    saved=await request();
  }catch{
    status.textContent="Couldn’t check links. Refresh the workspace and try again.";
    return;
  }
  if(!form.isConnected||!panel.open)return;
  status.textContent="";
  const active=add(form,"section","fileLinks");
  const label=add(active,"h3","","Active links");
  const date=time=>new Date(time).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
  function list(){
    active.replaceChildren(label);
    if(!saved.links.length)add(active,"p","helper","No active links.");
    for(const link of saved.links){
      const row=add(active,"div","fileLinkRow");
      const description=add(row,"div");
      add(description,"strong","",link.folder?"Folder · "+link.folder:link.title);
      add(description,"small","",link.count+(link.count===1?" file":" files")+" · Expires "+date(link.expires));
      const revoke=action(row,"Revoke",async()=>{
        if(!confirm("Turn off this link? Files already downloaded will stay with recipients."))return;
        revoke.disabled=true;
        try{
          await request({action:"revoke",id:link.id});
          saved.links=saved.links.filter(item=>item.id!==link.id);
          if(form.querySelector(".createdLink")?.dataset.id===link.id)form.querySelector(".createdLink").remove();
          list();
          status.textContent="Link revoked.";
        }catch(error){report(error);revoke.disabled=false}
      });
    }
  }
  list();
  if(!saved.enabled){
    status.textContent="Public file links haven’t been enabled for this workspace.";
    return;
  }
  if(failed||unsaved||revision!==saved.revision){status.textContent=changes;return}
  const library=currentLibrary();
  const uploads=library.items.filter(doc=>doc.filename);
  if(!uploads.length){
    status.textContent="Upload a file to Library first. External links stay with their providers.";
    return;
  }
  const choices=[["","Select a folder or document"]];
  for(const folder of library.folders){
    if(uploads.some(doc=>doc.folder===folder))choices.push(["f:"+folder,"Folder · "+folder]);
  }
  for(const doc of uploads)choices.push(["d:"+doc.id,doc.title+" · "+(doc.folder||doc.section||wholePlanLabel())]);
  const selected=choices.some(([key])=>key===libraryState.folder)?libraryState.folder:"";
  const pick=field("Folder or document","select",selected,{wide:true,choices});
  const preview=add(form,"div","filePreview");
  const days=field("Link expires in","select","7",{wide:true,choices:[["1","24 hours"],["7","7 days"],["30","30 days"]]});
  const actions=add(form,"div","editActions");
  const create=action(actions,"Create link",issue,"saveEdit");
  function selection(){
    const key=pick.value.slice(2);
    return pick.value.startsWith("f:")?{folder:key}:{file:key};
  }
  function review(){
    preview.replaceChildren();
    const {folder,file}=selection();
    const files=uploads.filter(item=>folder?item.folder===folder:item.id===file);
    create.disabled=!files.length;
    if(!files.length)return;
    add(preview,"strong","",files.length===1?"1 file included":files.length+" files included");
    const list=add(preview,"ul");
    for(const doc of files)add(list,"li","",doc.title===doc.filename?doc.title:doc.title+" · "+doc.filename);
    if(folder)add(preview,"p","","External links and future uploads stay out of this link.");
    add(preview,"p","","Moving, renaming, replacing or removing an included file ends this link.");
  }
  pick.onchange=review;
  review();
  form.append(status,active);
  async function issue(){
    if(failed||unsaved||saved.revision!==revision){status.textContent=changes;return}
    const scope=selection();
    create.disabled=pick.disabled=days.disabled=true;
    try{
      const {id,url,expires}=await request({action:"create",...scope,days:Number(days.value),revision});
      if(!form.isConnected||!panel.open)return;
      const files=uploads.filter(item=>scope.folder?item.folder===scope.folder:item.id===scope.file);
      saved.links.unshift({id,expires,...scope,count:files.length,title:files[0].title});
      list();
      pick.parentElement.remove();
      days.parentElement.remove();
      actions.remove();
      preview.remove();
      const box=add(form,"div","createdLink");
      box.dataset.id=id;
      const wrap=add(box,"label","editField");
      add(wrap,"span","","Partner link");
      const input=add(wrap,"input");
      input.readOnly=true;
      input.value=url;
      input.onclick=()=>input.select();
      panel.addEventListener("close",()=>box.remove(),{once:true});
      const buttons=add(box,"div","editActions");
      action(buttons,"Copy link",async()=>{
        try{await navigator.clipboard.writeText(url);status.textContent="Link copied."}
        catch{input.select();status.textContent="Copy the selected link."}
      },"saveEdit");
      form.prepend(box);
      input.focus();
      input.select();
      status.textContent="Copy this link before closing. It’s shown only once.";
    }catch(error){
      report(error);
      create.disabled=pick.disabled=days.disabled=false;
    }
  }
}
