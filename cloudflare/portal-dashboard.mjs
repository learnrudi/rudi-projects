// Account editing is limited to the owner audience and never changes a grant.
const home=location.pathname;
const guestPortal=home.startsWith("/shared/");
const data=JSON.parse(document.getElementById("workspaceData").textContent);
const brand=data.branding;
const wordmark=document.querySelector(".workspaceLink img");
const entry=["/","/projects/","/workspace/home","/shared/"].includes(home);
wordmark.closest("a").href=entry?"/workspace/":home;
document.querySelector("#accountMenu a").href="#settings";
// A transparent mark designed for a dark initiative header can disappear on
// the light dashboard. Only change white ink, retaining accent colors and alpha.
function lightHeaderLogo(image,ink){
  const {naturalWidth:width,naturalHeight:height}=image;
  if(!width||!height||width*height>1024*1024)return;
  const canvas=document.createElement("canvas");
  canvas.width=width;
  canvas.height=height;
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,width,height);
  const rgba=pixels.data;
  const color=[1,3,5].map(i=>parseInt(ink.slice(i,i+2),16));
  let white=0,visible=0,transparent=0;
  for(let i=0;i<rgba.length;i+=4){
    const alpha=rgba[i+3];
    if(!alpha){transparent++;continue}
    // Preserve designs that already have dark lettering or a dark outline.
    if(alpha>=128&&Math.max(rgba[i],rgba[i+1],rgba[i+2])<128)return;
    visible+=alpha;
    if(rgba[i]===255&&rgba[i+1]===255&&rgba[i+2]===255){
      white+=alpha;
      rgba.set(color,i);
    }
  }
  // Leave ordinary artwork and logos on a solid background alone.
  if(!transparent||white<=visible/2)return;
  ctx.putImageData(pixels,0,0);
  image.src=canvas.toDataURL();
  image.style.height="24px";
}
if(brand?.logo?.startsWith("data:image/")){
  if(brand.logoInk&&brand.logo.startsWith("data:image/png;base64,"))
    wordmark.addEventListener("load",()=>lightHeaderLogo(wordmark,brand.logoInk),{once:true});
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
  if(!data.manageSlug||!["profile","saveProfile","renamePerson","placePerson","linkSelf","unlinkSelf"].includes(action))throw Error("Unavailable in this workspace.");
  const options=action==="profile"?{}:{...sameOriginPost,headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...fields,action})};
  const response=await fetch("/projects/workspace/profile",{mode:"same-origin",cache:"no-store",redirect:"error",...options});
  if(response.status===409&&["renamePerson","placePerson"].includes(action))throw Error("This profile or team has changed. Refresh and check the assignment.");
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
if(!entry&&!data.manageSlug&&!location.hash&&data.plans.length>1)
  history.replaceState(null,"",home+"#portfolio");
if(entry){
  const tab=location.hash||(data.plans.length>1?"#portfolio":"");
  history.replaceState(null,"","/workspace/"+tab);
}
async function portalLibrary(){
  const response=await fetch("/projects/workspace/library",{mode:"same-origin",cache:"no-store",redirect:"error"});
  if(!response.ok)throw Error();
  return response.json();
}

function portalPortfolio(parent,plans,page,id,chart){
  const rows=chart?plans.map(p=>({...p,libraryVisible:true})):plans;
  return portfolioViews(parent,rows,page,id,{chart,loadLibrary:chart?portalLibrary:null,shared:!chart});
}
dashboard(data,{examples:false,portal:true,portfolioView:portalPortfolio,teamLayout:data.manageSlug?portalTeam:viewerTeam});
initiativeSettings();
window.addEventListener("hashchange",initiativeSettings);
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
