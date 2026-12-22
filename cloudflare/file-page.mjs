// Keep the key out of server request URLs, redirects, storage and referrers.
const token=location.hash.slice(1);
const heading=document.querySelector("h1");
const status=document.querySelector("#status");
const list=document.querySelector("#files");
function unavailable(){
  list.replaceChildren();
  heading.textContent="Link unavailable";
  status.textContent="Ask the sender for a new link. This one may have expired or been turned off.";
}
async function request(index){
  const response=await fetch("/s",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({token,index}),credentials:"omit",cache:"no-store",mode:"same-origin",redirect:"error"});
  if(!response.ok)throw Error("Unavailable");
  return response;
}
function fileRow({filename,title},index){
  const row=document.createElement("li");
  const info=document.createElement("div");
  const name=document.createElement("strong");
  name.textContent=title;
  info.append(name);
  if(title!==filename){
    const detail=document.createElement("small");
    detail.textContent=filename;
    info.append(detail);
  }
  const button=document.createElement("button");
  button.textContent="Download";
  button.setAttribute("aria-label","Download "+title);
  button.onclick=async()=>{
    button.disabled=true;
    try{
      const response=await request(index);
      const link=document.createElement("a");
      link.download=filename;
      link.href=URL.createObjectURL(await response.blob());
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    }catch{unavailable()}
    finally{button.disabled=false}
  };
  row.append(info,button);
  list.append(row);
}
async function openLink(){
  try{
    if(!/^[a-f0-9]{64}$/.test(token))return unavailable();
    const {files,expires,folder}=await (await request()).json();
    heading.textContent=folder||"Shared document";
    status.textContent=files.length+(files.length===1?" file":" files")+" · Available until "+new Date(expires).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
    files.forEach(fileRow);
  }catch{unavailable()}
}
window.addEventListener("hashchange",()=>location.reload());
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
openLink();
