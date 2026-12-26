// Only code from the pinned distribution can create the worker. Fetch no document
// URLs, fonts or scripts from a third party. The offline copy has the same digest.
let pdfEngine;
async function loadPDFEngine(){
  const local=document.getElementById("pdfAsset");
  let encoded=local?.textContent;
  if(!encoded){
    const res=await fetch(location.pathname,{headers:{Accept:"application/vnd.rudi.pdf-engine"},
      redirect:"error",credentials:"same-origin",mode:"same-origin",cache:"no-store"});
    if(!res.ok||res.headers.get("Content-Type")?.split(";")[0]!=="application/vnd.rudi.pdf-engine")throw Error("Missing PDF renderer");
    encoded=await res.text();
  }
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(btoa(String.fromCharCode(...hash))!==pdfDigest)throw Error("Unknown PDF renderer");
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const {main,worker}=await new Response(stream).json();
  await new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.type="module";
    const timeout=setTimeout(failed,10000);
    function cleanup(){
      clearTimeout(timeout);
      document.removeEventListener("pdfModuleReady",ready);
      script.remove();
    }
    function failed(){cleanup();reject(Error("PDF.js unavailable"))}
    function ready(){cleanup();resolve()}
    document.addEventListener("pdfModuleReady",ready);
    script.onerror=failed;
    script.textContent=main+'\ndocument.dispatchEvent(new Event("pdfModuleReady"));';
    document.head.append(script);
  });
  return {lib:globalThis.pdfjsLib,worker};
}

async function readPDF(bytes,signal){
  pdfEngine??=loadPDFEngine().catch(error=>{pdfEngine=null;throw error});
  const {lib,worker}=await pdfEngine;
  signal.throwIfAborted();
  const url=URL.createObjectURL(new Blob([worker],{type:"text/javascript"}));
  const port=new Worker(url,{type:"module"});
  const bridge=new lib.PDFWorker({port});
  const task=lib.getDocument({data:bytes,worker:bridge,useWorkerFetch:false,useWasm:false,
    isEvalSupported:false,enableXfa:false,maxImageSize:24000000,verbosity:0});
  signal.addEventListener("abort",()=>{
    task.destroy().catch(()=>{});
    bridge.destroy();
    port.terminate();
    URL.revokeObjectURL(url);
  },{once:true});
  return Promise.race([task.promise,new Promise((_,reject)=>{
    port.onerror=()=>reject(Error("PDF worker unavailable"));
    signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
  })]);
}
