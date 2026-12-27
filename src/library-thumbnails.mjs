// Cards reuse the authorized file route. External links never enter this queue.
function cardUnavailable(card){
  const thumb=card?.querySelector(".cardThumb");
  if(!thumb)return;
  thumb.removeAttribute("aria-hidden");
  thumb.setAttribute("role","status");
  thumb.textContent="Preview unavailable";
}

async function libraryArtwork(bytes,type,signal){
  const canvas=document.createElement("canvas");
  const context=canvas.getContext("2d");
  if(type==="application/pdf"){
    const pdf=await readPDF(bytes,signal);
    const page=await pdf.getPage(1);
    signal.throwIfAborted();
    const pageSize=page.getViewport({scale:1});
    const scale=Math.min(650/pageSize.width,980/pageSize.height);
    const viewport=page.getViewport({scale});
    canvas.width=Math.ceil(viewport.width);
    canvas.height=Math.ceil(viewport.height);
    const task=page.render({canvas,viewport,annotationMode:0});
    signal.addEventListener("abort",()=>task.cancel(),{once:true});
    await task.promise;
  }else if(type==="image/png"||type==="image/jpeg"){
    const image=await createImageBitmap(new Blob([bytes],{type}));
    try{
      const scale=Math.min(1,700/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      context.drawImage(image,0,0,canvas.width,canvas.height);
      canvas.className="cardImage";
    }finally{image.close()}
  }else throw Error("Unsupported thumbnail");
  return canvas;
}

function libraryThumbnails(signal){
  const sources=new WeakMap(),queue=new Set(),running=new Map();
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(isIntersecting)queue.add(target);
      else{
        queue.delete(target);
        running.get(target)?.abort();
      }
    }
    pump();
  });
  signal.addEventListener("abort",()=>{
    observer.disconnect();
    queue.clear();
    for(const job of running.values())job.abort();
  },{once:true});
  function pump(){
    if(signal.aborted)return;
    for(const node of queue){
      if(running.size>=2)break;
      if(running.has(node))continue;
      queue.delete(node);
      const job=new AbortController();
      running.set(node,job);
      render(node,job).finally(()=>{
        job.abort();
        running.delete(node);
        pump();
      });
    }
  }
  async function render(node,job){
    const file=sources.get(node);
    const {signal}=job;
    try{
      const bytes=await previewBytes(file,signal);
      signal.throwIfAborted();
      const canvas=await libraryArtwork(bytes,previewType(file.filename,bytes),signal);
      signal.throwIfAborted();
      if(!node.hasAttribute("role"))node.replaceChildren(canvas);
    }catch{
      if(!signal.aborted)cardUnavailable(node.closest(".documentCard"));
    }finally{
      if(!signal.aborted)observer.unobserve(node);
    }
  }
  return (node,file)=>{
    sources.set(node,file);
    observer.observe(node);
  };
}
