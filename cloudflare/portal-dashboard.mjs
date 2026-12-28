// No POST transport or cross-audience links on a reviewed workspace.
const home=location.pathname;
const guestPortal=home.startsWith("/shared/");
const data=JSON.parse(document.getElementById("workspaceData").textContent);
const brand=data.branding;
const wordmark=document.querySelector(".workspaceLink img");
wordmark.closest("a").href=home;
document.querySelector("#accountMenu a").href="#settings";
if(brand?.logo?.startsWith("data:image/")){
  wordmark.src=brand.logo;
  wordmark.alt=brand.name;
  wordmark.style.maxWidth="100px";
  wordmark.style.objectFit="contain";
}else if(brand?.name){
  const name=document.createElement("span");
  name.id="brandName";
  name.textContent=brand.name;
  wordmark.replaceWith(name);
}
if(/^#[a-f0-9]{6}$/i.test(brand?.accent))document.body.style.setProperty("--teal",brand.accent);
async function request(action){
  if(action!=="list")throw Error("Unavailable in this workspace.");
  const response=await fetch(home,{headers:{Accept:"application/json"},cache:"no-store",redirect:"error"});
  if(!response.ok)throw Error("Sign in again.");
  return response.json();
}
const role=labels[data.plans[0].role];
accountMenu(role,false,guestPortal?"Project guest":role);
dashboard(data,{examples:false});
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
