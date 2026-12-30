async function readLogo(file){
  if(file.size>4194304 || !["image/png","image/jpeg","image/webp"].includes(file.type))
    throw Error("Choose a PNG, JPEG or WebP image up to 4 MiB.");
  const bitmap=await createImageBitmap(file);
  try{
    const scale=Math.min(1,480/bitmap.width,180/bitmap.height);
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
    return canvas.toDataURL("image/png");
  }finally{bitmap.close()}
}

function workspaceSettings(){
  showPanel("Workspace settings","Branding","Customize the name, logo and colors for this plan.",palette[0][0]);
  const brand=activeBrand();
  const {form,field,finish}=editor();
  form.classList.add("brandEditor");
  const name=field("Workspace name","text",brand?.name??plan.name,{max:64,required:true,wide:true});
  const sample=add(form,"div","brandSample");
  sample.setAttribute("role","group");
  sample.setAttribute("aria-label","Brand preview");
  const banner=add(sample,"div","brandBanner");
  const tabs=add(sample,"div","brandTabs");
  add(tabs,"strong","","Overview");
  add(tabs,"span","","Team");
  const example=add(tabs,"span","","Header preview");
  function colorField(label,value){
    const input=field(label,"color",value);
    const row=add(input.parentElement,"span","brandColor");
    row.append(input);
    const code=add(row,"span");
    code.setAttribute("aria-hidden","true");
    input.setAttribute("aria-label",label);
    return input;
  }
  const header=colorField("Header color",brand?.header??"#17243a");
  const accent=colorField("Accent color",brand?.accent??"#177f74");
  const file=field("Upload logo","file","",{wide:true});
  file.accept="image/png,image/jpeg,image/webp";
  let logo=brand?.logo??"",serial=0;
  const remove=action(form,"Remove logo",()=>{serial++;file.value="";logo="";preview();ready()});
  function draft(){
    const foreground=header.value===brand?.header?brand.foreground:textOn(header.value);
    return {name:name.value,logo,header:header.value,foreground,accent:accent.value};
  }
  function preview(){
    banner.replaceChildren();
    banner.style.backgroundColor=header.value;
    banner.style.color=draft().foreground;
    if(logo){
      const img=add(banner,"img");
      img.alt=name.value;
      img.src=logo;
    }else add(banner,"strong","",name.value);
    if(logo||name.value!==plan.name)add(banner,"span","",plan.name);
    for(const color of [header,accent])color.nextElementSibling.textContent=color.value.toUpperCase();
    tabs.firstChild.style.borderColor=accent.value;
    example.style.backgroundColor=accent.value;
    example.style.color=textOn(accent.value);
    remove.hidden=!logo&&!file.value;
  }
  finish("Save branding",()=>commit(validatePlan({...plan,branding:draft()})));
  const save=form.querySelector(".saveEdit");
  const info=form.querySelector(".editInfo");
  function ready(error=""){
    info.textContent=error||"Use a PNG, JPEG or WebP logo up to 4 MiB. Saved copies keep these settings.";
    info.classList.toggle("warning",!!error);
    save.disabled=!!error;
  }
  file.onchange=async()=>{
    const token=++serial;
    const picked=file.files[0];
    if(!picked){ready();preview();return}
    save.disabled=true;
    try{
      const next=await readLogo(picked);
      if(token!==serial)return;
      logo=next;
      ready();
    }catch{
      if(token===serial)ready("Choose a valid PNG, JPEG or WebP up to 4 MiB.");
    }
    preview();
  };
  for(const el of [header,accent,name])el.oninput=preview;
  if(plan.branding)action(form.querySelector(".editActions"),"Restore default",()=>{
    const next={...plan};
    delete next.branding;
    commit(validatePlan(next));
    panel.close();
  });
  preview();
  ready();
}

function saveLibrary(library){
  commit(validatePlan({...plan,library}));
}
function placeDocument(doc,value){
  const next={...doc,folder:""};
  delete next.section;
  if(value.startsWith("s:"))next.section=value.slice(2);
  if(value.startsWith("f:"))next.folder=value.slice(2);
  return next;
}
function refileDocument(lib,doc,value){
  const items=lib.items.map(item=>item===doc?placeDocument(doc,value):item);
  saveLibrary({...lib,items});
}
function createFolder(){
  showPanel("Library","New folder","Organize documents in this workspace.",palette[0][0]);
  const {field,finish}=editor();
  const name=field("Folder name","text","",{wide:true,required:true,max:60});
  finish("Create folder",()=>{
    const lib=currentLibrary();
    const folder=name.value.trim();
    const next=validatePlan({...plan,library:{...lib,folders:[...lib.folders,folder]}});
    Object.assign(libraryState,{folder:"f:"+folder,query:"",type:"",linkStatus:""});
    commit(next);
  });
}
// Contents stay out of the page, so remember only how large each listed file is.
const listedSizes=new Map();
const dataSize=data=>data.length*3/4-(data.endsWith("==")?2:data.endsWith("=")?1:0);
async function embeddedSize(items){
  if(items.some(item=>listedFile(item)&&!listedSizes.has(item.digest)))
    for(const [digest,data] of await listedContents(items))listedSizes.set(digest,dataSize(data));
  return items.reduce((sum,item)=>sum+(item.data?dataSize(item.data):listedFile(item)?listedSizes.get(item.digest)??0:0),0);
}
async function sendOnlineFile(file,digest){
  await pending;
  if(failed||unsaved)throw Error("Save a copy of your changes and refresh before uploading.");
  const response=await fetch(location.pathname+"/uploads",{...sameOriginPost,
    headers:{"Content-Type":"application/octet-stream","X-File-SHA256":digest,"X-Plan-Revision":revision},body:file});
  if(response.status===409)throw Error("The saved plan changed. Refresh before uploading again.");
  if(response.status!==204)throw Error("File upload failed. Check your connection and try again.");
}
function documentForm(upload,item,target){
  const lib=target?.library??currentLibrary();
  const label=item?"Edit document":upload?"Upload file":"Link document";
  const online=onlinePlan&&document.body.dataset.fileLinks==="owner";
  const prompt=online?"Uploads stay in this private Library. Offline copies link to large files and require sign-in.":
    "Private to this workspace. Saved copies include uploaded files.";
  if(!target)showPanel("Library",label,prompt,palette[0][0]);
  const {form,field,finish}=editor(target?.body,target?.dialog);
  const file=upload&&!item?field("Choose file","file","",{wide:true,required:true}):null;
  const title=field("Document title","text",item?.title??"",{required:true,max:120,wide:true});
  const type=field("Document type","text",item?.type??"",{wide:true,max:36,
    suggestions:["Document","Website","Decision","Presentation","Spreadsheet","Design","Report"]});
  type.placeholder="Detect from link or filename";
  const url=upload?null:field("Document URL","url",item?.url??"",{required:true,wide:true});
  const folder=field("Section or folder","select","",{wide:true});
  filingOptions(folder,lib,item?filingValue(item):target?"project":libraryState.folder||"project");
  let attachment=item;
  const limits=online?"Up to 50 MiB per file and 500 MiB per plan.":"Up to 1 MiB per file and 2 MiB total. Link larger files.";
  finish(target?"Add to task":upload?"Save file":"Save document",()=>{
    if(upload&&!attachment)throw Error("Choose a valid file first.");
    const record=placeDocument({...(upload?attachment:{url:url.value}),id:item?.id??crypto.randomUUID(),
      title:title.value,type:type.value.trim()},folder.value);
    const items=item?lib.items.map(i=>i===item?record:i):[...lib.items,record];
    const next=validatePlan({...plan,library:{...lib,items}});
    if(target&&!target.immediate)return target.attach(next.library.items.at(-1),attachment?.storedBytes?file.files[0]:null);
    const apply=()=>{
      if(target)return target.attach(next.library.items.at(-1));
      Object.assign(libraryState,{folder:libraryState.folder?folder.value:"",query:"",type:"",linkStatus:""});
      commit(next);
    };
    if(!file||!attachment.storedBytes)return apply();
    const selected=file.files[0];
    info.textContent="Uploading to private storage…";
    for(const el of [save,file,title,type,folder])el.disabled=true;
    return sendOnlineFile(selected,attachment.digest).then(()=>{
      if(form.isConnected&&(target?.dialog??panel).open)apply();
    }).finally(()=>{for(const el of [save,file,title,type,folder])el.disabled=false});
  },upload?limits:"Use an HTTPS link. The provider controls access.");
  if(!file)return;
  file.accept=documentTypes.map(t=>"."+t).join(",");
  const save=form.querySelector(".saveEdit"),info=form.querySelector(".editInfo");
  const hint=info.textContent;
  save.disabled=true;
  file.onchange=async()=>{
    const selected=file.files[0];
    attachment=null;
    save.disabled=true;
    info.textContent=hint;
    if(!selected)return;
    if(!selected.size||selected.size>(online?onlineFileLimit:libraryFileLimit)){
      info.textContent=online?"Choose a nonempty file up to 50 MiB.":"Choose a nonempty file up to 1 MiB.";
      return;
    }
    info.textContent="Checking file…";
    const full=await embeddedSize(lib.items)+selected.size>libraryLimit;
    if(selected!==file.files[0])return;
    if(!online&&full){
      info.textContent="The Library holds up to 2 MiB of files. Link larger documents instead.";
      return;
    }
    if(online&&(selected.size>libraryFileLimit||full)){
      try{
        const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",await selected.arrayBuffer()));
        if(selected!==file.files[0])return;
        const digest=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
        attachment={filename:selected.name,storedBytes:selected.size,digest};
        title.value=selected.name.slice(0,120);
        info.textContent=hint;
        save.disabled=false;
      }catch{if(selected===file.files[0])info.textContent="Unable to read this file."}
      return;
    }
    const reader=new FileReader();
    reader.onload=()=>{
      if(selected!==file.files[0])return;
      attachment={filename:selected.name,data:reader.result.split(",")[1]};
      title.value=selected.name.slice(0,120);
      info.textContent=hint;
      save.disabled=false;
    };
    reader.onerror=()=>{info.textContent="Unable to read this file."};
    reader.readAsDataURL(selected);
  };
}
function libraryActions(menu,filters){
  viewAction(menu,"Upload file",()=>documentForm(true),"upload");
  viewAction(menu,"Add link",()=>documentForm(false),"link");
  viewAction(menu,"New folder",createFolder,"folder");
  if(onlinePlan&&document.body.dataset.fileLinks==="owner"&&typeof openFileLinks==="function")
    viewAction(filters,"Share files",openFileLinks,"share","Share").classList.add("libraryShare");
}
