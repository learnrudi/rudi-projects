// Only the hosted portal can treat a reviewed PDF link as a file. Ordinary
// web links keep their existing navigation and are never fetched for previews.
function libraryFile(item){
  if(item.filename)return item;
  if(!item.url||document.body.dataset.libraryPortal!=="true")return;
  const url=new URL(item.url);
  if(url.origin!==location.origin||url.search||url.hash||
      !/^\/(?:projects\/)?[a-z0-9-]+\/library\/[a-zA-Z0-9_-]+\.pdf$/.test(url.pathname))return;
  return {...item,filename:url.pathname.split("/").pop()};
}

async function previewBytes(file,signal){
  if(file.data)return Uint8Array.from(atob(file.data),c=>c.charCodeAt(0));
  // A digest marks a file that the hosted page lists without its contents.
  const url=file.url||(file.digest&&onlineFileURL(file));
  if(!url||new URL(url).origin!==location.origin)throw Error("Unknown file");
  const response=await fetch(url,{signal,mode:"same-origin",credentials:"same-origin",cache:"no-store",redirect:"error"});
  if(!response.ok||file.digest&&!response.headers.has("content-disposition")||
     file.url&&response.headers.get("content-type")?.split(";")[0]!=="application/pdf")
    throw Error("File unavailable");
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(file.storedBytes&&bytes.byteLength!==file.storedBytes)throw Error("Incomplete file");
  if(file.url&&previewType(file.filename,bytes)!=="application/pdf")throw Error("Expected a PDF");
  return bytes;
}

// A filename or uploaded content type cannot opt into HTML, SVG or script execution.
function previewType(filename,bytes){
  const suffix=filename.split(".").pop().toLowerCase();
  const start=String.fromCharCode(...bytes.subarray(0,8));
  if(suffix==="pdf"&&start.startsWith("%PDF-"))return "application/pdf";
  if(suffix==="png"&&start==="\x89PNG\r\n\x1a\n")return "image/png";
  if(["jpeg","jpg"].includes(suffix)&&start.startsWith("\xff\xd8\xff"))return "image/jpeg";
  if(["txt","csv","md"].includes(suffix))return "text/plain";
  if(["docx","xlsx","pptx"].includes(suffix))return suffix;
}

function previewFile(file){
  const dialog=add(document.body,"dialog","filePreview");
  dialog.setAttribute("aria-labelledby","previewTitle");
  const bar=add(dialog,"div","previewBar");
  const info=add(bar,"div","previewInfo");
  add(info,"h2","",file.title).id="previewTitle";
  const details=add(info,"div","previewMeta",file.filename);
  const controls=add(bar,"div","previewControls");
  const open=add(controls,"a","previewOpen","Open in new tab");
  open.target="_blank";
  open.rel="noopener noreferrer";
  open.hidden=true;
  const download=action(controls,"Download",saveOriginal,"previewDownload");
  download.hidden=true;
  const close=button(bar,"previewClose","Close preview",()=>dialog.close());
  close.textContent="×";
  const body=add(dialog,"div","previewBody");
  function message(text){
    body.replaceChildren();
    add(body,"p","previewMessage",text).setAttribute("role","status");
  }
  const controller=new AbortController(),urls=[];
  function localURL(bytes,type){
    const url=URL.createObjectURL(new Blob([bytes],{type}));
    urls.push(url);
    return url;
  }
  dialog.onclose=()=>{
    controller.abort();
    dialog.remove();
    for(const url of urls)URL.revokeObjectURL(url);
  };
  dialog.onclick=event=>{
    if(event.target!==dialog)return;
    const box=dialog.getBoundingClientRect();
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();
  };
  dialog.showModal();
  close.focus({preventScroll:true});
  message("Loading preview…");
  function unavailable(){
    open.hidden=download.hidden=true;
    open.removeAttribute("href");
    message("Unable to open this file. Check your sign-in and Library access, then try again.");
  }
  async function saveOriginal(){
    // Recheck online access at download time, even if the preview is still open.
    download.disabled=true;
    try{
      const bytes=await previewBytes(file,controller.signal);
      if(!dialog.open)return;
      const link=document.createElement("a");
      link.download=file.filename;
      link.href=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }catch{
      if(dialog.open)unavailable();
    }finally{
      download.disabled=false;
    }
  }
  async function display(){
    const bytes=await previewBytes(file,controller.signal);
    if(!dialog.open)return;
    const type=previewType(file.filename,bytes);
    const size=bytes.length>=1048576?(bytes.length/1048576).toFixed(1)+" MB":Math.max(1,Math.round(bytes.length/1024))+" KB";
    details.textContent=(file.filename===file.title?file.filename.split(".").pop().toUpperCase():file.filename)+" · "+size;
    download.hidden=false;
    if(!type)return message("Preview unavailable. Download the original to open it in its app.");
    const office=["docx","xlsx","pptx"].includes(type);
    const text=office?await officePreview(bytes,type):null;
    if(!dialog.open)return;
    if(office)details.textContent+=" · Text preview";
    const src=localURL(text??bytes,office||type==="text/plain"?"text/plain;charset=utf-8":type);
    open.href=file.url||src;
    open.hidden=false;
    body.replaceChildren();
    if(type==="application/pdf"){
      if(navigator.pdfViewerEnabled===false)return message("Use Open in new tab or Download to view this PDF on your device.");
      const frame=add(body,"iframe","previewPDF");
      frame.title=file.title;
      frame.src=src+"#toolbar=0&view=FitH";
    }else if(type.startsWith("image/")){
      const image=add(body,"img","previewImage");
      image.alt=file.title;
      image.onerror=()=>message("This image could not be displayed. Download the original to check the file.");
      image.src=src;
    }else{
      const limit=1024*1024;
      const shown=text??new TextDecoder().decode(bytes.subarray(0,limit));
      const pre=add(body,"pre","previewText",shown+(text===null&&bytes.length>limit?"\n\nPreview limited to 1 MB. Open in a new tab for the full file.":""));
      pre.tabIndex=0;
    }
  }
  display().catch(()=>{
    if(!dialog.open)return;
    if(download.hidden)unavailable();
    else message("Preview unavailable. Download the original to open it in its app.");
  });
}
