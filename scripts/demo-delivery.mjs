// Only the public static sites use these assets. Keep portable pages and reviewed
// company originals self-contained and derive all hashes from the final bytes.
import {createHash} from "node:crypto";
import {pdfAsset,pdfPolicy} from "../src/pdf-assets.mjs";
import {plansTag} from "./company-editor.mjs";

const integrity=body=>"sha256-"+createHash("sha256").update(body).digest("base64");

function asset(files,body){
  const src="/demo-"+createHash("sha256").update(body).digest("hex")+".js";
  files[src.slice(1)]=body;
  return {src,integrity:integrity(body)};
}

// Serialized into the entry page. Keep a single history entry and retain deep
// links, including the personal workspace and draft links from older releases.
function start(page,dashboard){
  if(dashboard){
    const query=new URLSearchParams(location.search);
    if(query.has("examples"))history.replaceState(null,"","/?draft="+crypto.randomUUID());
    else if(!["personal","example","draft","new"].some(key=>query.has(key))&&location.hash!=="#draft"){
      history.replaceState(null,"","/workspace"+location.hash);
      page=dashboard;
    }
  }
  const script=document.createElement("script");
  script.integrity=page.integrity;
  script.src=page.src;
  script.onerror=()=>{document.getElementById("loading").textContent="Couldn’t load this page. Reload to try again."};
  document.head.append(script);
}

// The integrity-checked asset contains only generated markup. Scripts parsed
// here are inert. Activate only the single, separately hash-pinned app module.
function mount(html){
  const doc=new DOMParser().parseFromString(html,"text/html");
  const data=doc.getElementById("companyPlans");
  if(data)data.textContent=document.getElementById("companyPlans").textContent;
  const inert=doc.querySelector('script[type="module"]');
  const app=document.createElement("script");
  app.type="module";
  app.textContent=inert.textContent;
  document.documentElement.replaceWith(document.adoptNode(doc.documentElement));
  inert.replaceWith(app);
}

function loadRenderer(file){
  const target=document.getElementById("pdfAsset");
  if(target.textContent)return;
  if(target.pending)return target.pending;
  target.pending=new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.src=file.src;
    script.integrity=file.integrity;
    script.onload=script.onerror=()=>{
      script.remove();
      delete target.pending;
      if(target.textContent)resolve();
      else reject(Error("Missing PDF renderer"));
    };
    document.head.append(script);
  });
  return target.pending;
}

function lazyPDF(html,renderer){
  const preview="async function loadPDFEngine(){";
  const save="async function saveCopy() {\n  try {";
  // Chromium blocks blob module workers on file: pages. Only a downloaded
  // copy uses the verified worker bytes as a data URL. Web CSP stays blob-only.
  const worker='URL.createObjectURL(new Blob([worker],{type:"text/javascript"}))';
  const offline='location.protocol==="file:"?"data:text/javascript;charset=utf-8,"+encodeURIComponent(worker):';
  const load="await ensureDemoPDF("+JSON.stringify(renderer)+");";
  const helper="const ensureDemoPDF="+loadRenderer.toString()+";\n";
  for(const marker of [pdfAsset,preview,save,worker]){
    if(html.split(marker).length!==2)throw Error("Check the static PDF template");
  }
  return html.replace(pdfAsset,"")
    .replace(worker,()=>offline+worker)
    .replace(preview,()=>helper+preview+"\n  "+load)
    .replace(save,()=>save+"\n    "+load+'\n    template.querySelector("#pdfAsset").textContent=document.getElementById("pdfAsset").textContent;');
}

function bundle(files,html){
  const modules=[...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  if(modules.length!==1)throw Error("Expected one demo module");
  const body="("+mount.toString()+")("+JSON.stringify(html)+");\n";
  return {file:asset(files,body),module:integrity(modules[0][1])};
}

function entry(files,name,page,hashes,plans="",dashboard){
  const script="("+start.toString()+")("+JSON.stringify(page.file)+(dashboard?","+JSON.stringify(dashboard.file):"")+");";
  const robots=plans?'<meta name="robots" content="noindex,nofollow,noarchive">':"";
  files[name]='<!doctype html><html lang="en"><meta charset="utf-8">'+robots+
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>RUDI Workspace</title>'+
    '<body><p id="loading" role="status">Loading RUDI Workspace…</p>'+plans+'<script>'+script+'</script></body></html>';
  hashes.add(integrity(script)).add(page.file.integrity).add(page.module);
}

function policy(block,hashes){
  const allowed=Array.from(hashes,hash=>"'"+hash+"'").join(" ");
  const updated=block.replace(/script-src [^;]+; worker-src blob:; font-src data: blob:/,()=>"script-src "+allowed+" "+pdfPolicy);
  if(updated===block)throw Error("Check the public demo script policy");
  return updated;
}

export function staticDemoFiles(source,adapt=(html)=>html){
  const files={"404.html":source["404.html"]};
  const renderer=asset(files,'document.getElementById("pdfAsset").textContent='+JSON.stringify(pdfAsset)+";\n");
  const hashes=new Set([renderer.integrity]);
  const dashboard=bundle(files,source["workspace.html"]);
  const editor=lazyPDF(source["index.html"].replace(/<head><script>[\s\S]*?<\/script>/,"<head>"),renderer);
  entry(files,"index.html",bundle(files,adapt(editor,false)),hashes,"",dashboard);
  entry(files,"workspace.html",dashboard,hashes);
  entry(files,"portfolio.html",bundle(files,source["portfolio.html"]),hashes);

  const [global,...companies]=source._headers.trimEnd().split("\n/");
  files._headers=policy(global,hashes)+"\n";
  for(const block of companies){
    const name=block.split("\n")[0]+".html";
    const html=source[name];
    const data=html.split(plansTag)[1]?.split("</script>")[0];
    if(!data)throw Error("Missing reviewed company samples");
    const plans=plansTag+data+"</script>";
    const shell=html.replace(plans,()=>plansTag+"</script>");
    const pins=new Set([renderer.integrity]);
    entry(files,name,bundle(files,adapt(lazyPDF(shell,renderer),true)),pins,plans);
    files._headers+="/"+policy(block,pins)+"\n";
  }
  files._headers+="/demo-*.js\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n";
  return files;
}
