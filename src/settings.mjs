// Shared and portable editors render the same validated workspace identity.
const defaultLogo=document.getElementById("companyLogo").getAttribute("src");
const presetBrand=JSON.parse(document.getElementById("workspaceBrand").textContent);
const activeBrand=()=>plan.branding??presetBrand;
const textOn=color=>contrast(color,"#ffffff")>=4.5?"#ffffff":"#000000";

function paintBrand(){
  const brand=activeBrand();
  const root=document.documentElement;
  root.classList.toggle("branded",!!brand);
  const logo=get("companyLogo");
  logo.src=brand?.logo||defaultLogo;
  logo.alt=brand?.name||"RUDI";
  logo.hidden=!!brand && !brand.logo;
  get("brandName").hidden=!logo.hidden;
  get("brandName").textContent=brand?.name??"";
  get("powered").hidden=!brand;
  for(const [key,value] of Object.entries({
    header:brand?.header,foreground:brand?.foreground,accent:brand?.accent,
    button:brand?textOn(brand.accent):null,
    link:brand&&contrast(brand.accent,"#ffffff")>=4.5?brand.accent:null
  }))root.style.setProperty("--brand-"+key,value??"");
}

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
  showPanel("Workspace settings","Branding","Customize the logo and colors for this workspace.",palette[0][0]);
  const brand=activeBrand();
  const {form,field,finish}=editor();
  const name=field("Workspace name","text",brand?.name??plan.name,{max:64,required:true,wide:true});
  const sample=add(form,"div","brandSample");
  const file=field("Upload logo","file","",{wide:true});
  file.accept="image/png,image/jpeg,image/webp";
  let logo=brand?.logo??"",serial=0;
  const remove=action(form,"Remove logo",()=>{serial++;file.value="";logo="";preview();ready()});
  const header=field("Header color","color",brand?.header??"#17243a");
  const accent=field("Accent color","color",brand?.accent??"#177f74");
  function draft(){
    const foreground=header.value===brand?.header?brand.foreground:textOn(header.value);
    return {name:name.value,logo,header:header.value,foreground,accent:accent.value};
  }
  function preview(){
    sample.replaceChildren();
    sample.style.backgroundColor=header.value;
    sample.style.color=draft().foreground;
    if(logo){
      const img=add(sample,"img");
      img.alt=name.value;
      img.src=logo;
    }else add(sample,"strong","",name.value);
    add(sample,"span","",plan.name);
    const tab=add(sample,"i");
    tab.style.backgroundColor=accent.value;
    remove.hidden=!logo&&!file.value;
  }
  finish("Save branding",()=>commit(validatePlan({...plan,branding:draft()})));
  const save=form.querySelector(".saveEdit");
  const info=form.querySelector(".editInfo");
  function ready(error=""){
    info.textContent=error||"PNG, JPEG or WebP up to 4 MiB. Shared edits and saved copies keep this identity.";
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

const libraryState={folder:"",query:""};
const currentLibrary=()=>plan.library??{folders:[],items:[]};
function saveLibrary(library){
  commit(validatePlan({...plan,library}));
}
function createFolder(){
  showPanel("Library","New folder","Organize documents in this workspace.",palette[0][0]);
  const {field,finish}=editor();
  const name=field("Folder name","text","",{wide:true,required:true,max:60});
  finish("Create folder",()=>{
    const lib=currentLibrary();
    const folder=name.value.trim();
    const next=validatePlan({...plan,library:{...lib,folders:[...lib.folders,folder]}});
    Object.assign(libraryState,{folder,query:""});
    commit(next);
  });
}
function documentForm(upload,item){
  const lib=currentLibrary();
  const label=item?"Edit document":upload?"Upload file":"Link document";
  showPanel("Library",label,"Private to this workspace. Saved copies include uploaded files.",palette[0][0]);
  const {form,field,finish}=editor();
  const file=upload&&!item?field("Choose file","file","",{wide:true,required:true}):null;
  const title=field("Document title","text",item?.title??"",{required:true,max:120,wide:true});
  const url=upload?null:field("Document URL","url",item?.url??"",{required:true,wide:true});
  const folder=field("Folder","select",item?.folder??libraryState.folder,{
    wide:true,choices:[["","Unfiled"],...lib.folders.map(f=>[f,f])]
  });
  let attachment=item;
  finish(upload?"Save file":"Save document",()=>{
    if(upload&&!attachment)throw Error("Choose a valid file first.");
    const record={...(upload?attachment:{url:url.value}),id:item?.id??crypto.randomUUID(),
      title:title.value,folder:folder.value};
    const items=item?lib.items.map(i=>i===item?record:i):[...lib.items,record];
    const next=validatePlan({...plan,library:{...lib,items}});
    Object.assign(libraryState,{folder:folder.value,query:""});
    commit(next);
  },upload?"Up to 1 MiB per file and 2 MiB total. Link larger files.":"Use an HTTPS link. The provider controls access.");
  if(!file)return;
  file.accept=documentTypes.map(t=>"."+t).join(",");
  const save=form.querySelector(".saveEdit"),info=form.querySelector(".editInfo");
  const hint=info.textContent;
  save.disabled=true;
  file.onchange=()=>{
    const selected=file.files[0];
    attachment=null;
    save.disabled=true;
    info.textContent=hint;
    if(!selected)return;
    if(!selected.size||selected.size>1048576){
      info.textContent="Choose a nonempty file up to 1 MiB.";
      return;
    }
    const reader=new FileReader();
    reader.onload=()=>{
      if(selected!==file.files[0])return;
      attachment={filename:selected.name,data:reader.result.split(",")[1]};
      title.value=selected.name.slice(0,120);
      save.disabled=false;
    };
    reader.onerror=()=>{info.textContent="Unable to read this file."};
    reader.readAsDataURL(selected);
  };
}
function downloadFile(item){
  const data=Uint8Array.from(atob(item.data),c=>c.charCodeAt(0));
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([data],{type:"application/octet-stream"}));
  link.download=item.filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function drawLibrary(root,top){
  const lib=currentLibrary();
  if(!lib.folders.includes(libraryState.folder))libraryState.folder="";
  const tools=add(top,"div","libraryActions");
  action(tools,"New folder",createFolder);
  action(tools,"Link document",()=>documentForm(false));
  action(tools,"Upload file",()=>documentForm(true),"primary");
  const filters=add(root,"div","libraryActions");
  const search=add(filters,"input");
  search.type="search";
  search.placeholder="Search library";
  search.setAttribute("aria-label",search.placeholder);
  search.value=libraryState.query;
  const folder=add(filters,"select");
  folder.setAttribute("aria-label","Filter by folder");
  add(folder,"option","","All folders").value="";
  for(const f of lib.folders)add(folder,"option","",f).value=f;
  folder.value=libraryState.folder;
  const list=add(root,"div","libraryList");
  function display(){
    libraryState.folder=folder.value;
    libraryState.query=search.value;
    const query=search.value.trim().toLowerCase();
    list.replaceChildren();
    for(const doc of lib.items){
      if(folder.value&&folder.value!==doc.folder)continue;
      if(![doc.title,doc.filename,doc.folder,doc.url].join(" ").toLowerCase().includes(query))continue;
      const row=add(list,"div","docRow");
      const line=add(row,"div");
      if(doc.url){
        const link=add(line,"a","",doc.title);
        link.href=doc.url;
        link.target="_blank";
        link.rel="noopener noreferrer";
      }else action(line,doc.title,()=>downloadFile(doc)).setAttribute("aria-label","Download "+doc.title);
      add(line,"small","",(doc.folder||"Unfiled")+" · "+(doc.url?new URL(doc.url).hostname:doc.filename));
      action(row,"Edit",()=>documentForm(!doc.url,doc));
      action(row,"Remove",()=>{
        if(confirm("Remove “"+doc.title+"” from this workspace?"))
          saveLibrary({...lib,items:lib.items.filter(i=>i!==doc)});
      });
    }
    if(!list.children.length)add(list,"p","",lib.items.length?"No matching documents.":"Upload a file or link a document to get started.");
  }
  search.oninput=folder.onchange=display;
  display();
}
