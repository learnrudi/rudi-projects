// Account editing is limited to the owner audience and never changes a grant.
const home=location.pathname;
const guestPortal=home.startsWith("/shared/");
const data=JSON.parse(document.getElementById("workspaceData").textContent);
const brand=data.branding;
const wordmark=document.querySelector(".workspaceLink img");
const entry=["/","/projects/","/workspace/home","/shared/"].includes(home);
wordmark.closest("a").href=entry?"/workspace/":home;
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
async function request(action,fields={}){
  if(action==="list"){
    const response=await fetch(home,{headers:{Accept:"application/json"},cache:"no-store",redirect:"error"});
    if(!response.ok)throw Error("Sign in again.");
    return response.json();
  }
  if(!data.manageSlug||!["profile","saveProfile","linkSelf","unlinkSelf"].includes(action))throw Error("Unavailable in this workspace.");
  const options=action==="profile"?{}:{...sameOriginPost,headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...fields,action})};
  const response=await fetch("/projects/workspace/profile",{mode:"same-origin",cache:"no-store",redirect:"error",...options});
  if(response.status===409)throw Error("Your profile has changed. Close and reopen it to try again.");
  if(!response.ok)throw Error("Profile unavailable. Check your sign-in and try again.");
  const card=await response.json();
  if(card.email)document.querySelector("#profileEmail").textContent=card.email;
  return card;
}
const role=labels[data.plans[0].role];
accountMenu(role,false,guestPortal?"Workspace guest":role);
if(data.manageSlug)enablePersonalCard();
// Share one bookmark. Keep the original audience-specific endpoint in home
// for refreshes so an API response can never follow a sign-in redirect.
if(entry){
  const tab=location.hash||(data.plans.length>1?"#portfolio":"");
  history.replaceState(null,"","/workspace/"+tab);
}
dashboard(data,{examples:false,portal:true,teamLayout:data.manageSlug?portalTeam:null});
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
