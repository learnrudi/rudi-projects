// Only the hosted portal can treat a reviewed PDF link as a file. Ordinary
// web links keep their existing navigation and are never fetched for previews.
function libraryFile(item){
  if(item.filename)return item;
  if(!item.url||document.body.dataset.libraryPortal!=="true")return;
  const url=new URL(item.url);
  if(url.origin!==location.origin||url.search||url.hash||
      !/^\/(?:(?:projects|shared)\/)?[a-z0-9-]+\/library\/[a-zA-Z0-9_-]+\.pdf$/.test(url.pathname))return;
  return {...item,filename:url.pathname.split("/").pop()};
}

async function previewBytes(file,signal){
  if(typeof file.loadRequest==="function")return file.loadRequest();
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

async function downloadLibraryFile(file,signal){
  const bytes=await previewBytes(file,signal);
  if(signal.aborted)return;
  const link=document.createElement("a");
  link.download=file.filename;
  link.href=URL.createObjectURL(new Blob([bytes],{type:"application/octet-stream"}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

function previewFile(items,selected,cards){
  const shown=items.filter(item=>libraryFile(item));
  const files=shown.map(libraryFile);
  let index=shown.indexOf(selected),current;
  const dialog=add(document.body,"dialog","filePreview");
  dialog.setAttribute("aria-labelledby","previewTitle");
  const header=previewHeader(dialog,files,move);
  const body=add(dialog,"div","previewBody");
  function move(step){
    if(!files[index+step])return;
    current?.abort();
    current=new AbortController();
    index+=step;
    header.reset(index);
    showLibraryFile(files[index],body,header,current.signal,cards?.get(shown[index]));
  }
  dialog.onclose=()=>{
    current?.abort();
    dialog.remove();
  };
  dialog.onclick=event=>{
    if(event.target!==dialog)return;
    const box=dialog.getBoundingClientRect();
    if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close();
  };
  dialog.onkeydown=event=>{
    if(event.target.matches("input")||event.altKey||event.metaKey||event.ctrlKey)return;
    if(event.key==="ArrowLeft"||event.key==="ArrowRight"){
      event.preventDefault();
      move(event.key==="ArrowLeft"?-1:1);
    }
  };
  dialog.showModal();
  header.close.focus({preventScroll:true});
  move(0);
}

function showLibraryFile(file,body,{details,open,download},signal,card){
  function message(text){
    body.replaceChildren();
    add(body,"p","previewMessage",text).setAttribute("role","status");
  }
  const stop=new AbortController();
  const previewSignal=AbortSignal.any([stop.signal,signal]);
  function unavailable(){
    cardUnavailable(card);
    stop.abort();
    open.hidden=download.hidden=true;
    open.removeAttribute("href");
    message("Unable to open this file. Check your sign-in and Library access, then try again.");
  }
  message("Loading preview…");
  body.scrollTop=body.scrollLeft=0;
  download.onclick=async()=>{
    download.disabled=true;
    try{
      // Recheck permissions even when the document is already on screen.
      await downloadLibraryFile(file,signal);
    }catch{
      if(!signal.aborted)unavailable();
    }finally{
      if(!signal.aborted)download.disabled=false;
    }
  };
  async function display(){
    const bytes=await previewBytes(file,signal);
    previewSignal.throwIfAborted();
    const type=previewType(file.filename,bytes);
    const size=bytes.length>=1048576?(bytes.length/1048576).toFixed(1)+" MB":Math.max(1,Math.round(bytes.length/1024))+" KB";
    details.textContent=(file.filename===file.title?file.filename.split(".").pop().toUpperCase():file.filename)+" · "+size;
    download.hidden=false;
    if(!type)return message("Preview unavailable. Download the original to open it in its app.");
    const office=["docx","xlsx","pptx"].includes(type);
    const extracted=office?await officePreview(bytes,type):null;
    previewSignal.throwIfAborted();
    if(office)details.textContent+=" · Text preview";
    const src=file.url||URL.createObjectURL(new Blob([extracted?.text??bytes],{type:office||type==="text/plain"?"text/plain;charset=utf-8":type}));
    if(!file.url)previewSignal.addEventListener("abort",()=>URL.revokeObjectURL(src),{once:true});
    open.href=src;
    open.hidden=false;
    body.replaceChildren();
    if(type==="application/pdf"){
      const root=add(body,"section","previewPDF");
      return pdfReader(root,bytes,previewSignal);
    }
    if(type.startsWith("image/")){
      const image=add(body,"img","previewImage");
      image.alt=file.title;
      image.onerror=()=>{if(image.isConnected)message("Could not display this image. Download the original to check the file.")};
      image.src=src;
    }else if(office){
      officePages(body,extracted.sections,type);
    }else{
      const limit=1024*1024;
      const shown=new TextDecoder().decode(bytes.subarray(0,limit));
      const pre=add(body,"pre","previewText",shown+(bytes.length>limit?"\n\nPreview limited to 1 MB. Open in a new tab for the full file.":""));
      pre.tabIndex=0;
    }
  }
  display().catch(()=>{
    if(previewSignal.aborted)return;
    if(download.hidden)unavailable();
    else message("Preview unavailable. Download the original to open it in its app.");
  });
}
