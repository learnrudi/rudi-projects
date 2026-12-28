// The two Access audiences have separate paths. Guests only see the invitation.
const guestPortal=location.pathname.startsWith("/shared/");
const home=guestPortal?"/shared":"/workspace";
const path=location.pathname.slice(home.length).split("/").filter(Boolean);
const account=document.querySelector("#account");
const root=document.querySelector("main");
const statusBox=document.querySelector("#message");
const labels={owner:"Owner",viewer:"View only",contributor:"Contributor"};
const destination=slug=>home+"/plans/"+slug;
function node(parent,tag,text,cls){
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  if(cls)el.className=cls;
  parent.append(el);
  return el;
}
function link(parent,text,href,cls){
  const a=node(parent,"a",text,cls);
  a.href=href;
  return a;
}
function button(parent,text,run,cls){
  const b=node(parent,"button",text,cls);
  b.type="button";
  b.onclick=async()=>{
    b.disabled=true;
    try{await run()}catch(error){message(error.message,true)}finally{b.disabled=false}
  };
  return b;
}
function message(text,warning=false){
  statusBox.textContent=text;
  statusBox.className=warning?"warning":"";
}
function heading(title,subtitle){
  root.replaceChildren();
  node(root,"h1",title);
  if(subtitle)node(root,"p",subtitle);
}
async function request(action,fields={}){
  const res=await fetch(home+"/api",{...sameOriginPost,credentials:"same-origin",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...fields})})
    .catch(()=>{throw Error("Connection interrupted. Sign in again or retry. Your local draft is safe.")});
  const body=await res.json().catch(()=>null);
  if(body?.reason==="unitChanged")throw Error("The assignment or settings changed. Reload and try again.");
  if(body?.reason==="unitInput")throw Error("Use a valid business unit name or selection.");
  if(body?.reason==="duplicateUnit")throw Error("This business unit already exists.");
  if(body?.reason==="profileChanged")throw Error("The profile changed or is already linked. Reload and check Team.");
  if(body?.reason==="reservedClient")throw Error("Unassigned is reserved for plans without a client. Choose another name.");
  if(body?.reason==="clientName")throw Error("A client with this name already exists.");
  if(body?.reason==="clientInput")throw Error("Enter a valid name and check your selections.");
  if(body?.reason==="clientChanged")throw Error("The client or plan changed. Reload the workspace and try again.");
  if(res.status===409&&body?.savedTabs&&fields.keepRevision===undefined)return body;
  if(res.status===409&&body?.slug)return {...body,changed:true};
  if(!res.ok||!body)throw Error(({
    401:"Sign in again with your approved email address and select Send login code.",
    403:"This account does not have access, or the invitation is no longer valid.",
    400:"Check the email address and selected permission.",
    409:"Access has already changed. Reload to see the latest list.",
    413:"The plan is too large. Keep a local copy and reduce the attached files.",
    422:"This plan could not be imported. Check the file format and size."
  })[res.status]||"Could not confirm the change. Retry or reload. Your browser draft is safe.");
  return body;
}

function saveScreen(clients){
  heading("Save online","Review the plan before saving it to your private RUDI workspace. Your original stays in this browser.");
  const stage=node(root,"section");
  function review(plan){
    stage.replaceChildren();
    node(stage,"small",plan.type);
    node(stage,"h2",plan.name);
    node(stage,"p",plan.tasks.length+" tasks · "+plan.team.length+" team members · "+(plan.library?.items?.length||0)+" documents");
    node(stage,"p","This includes all tabs and files. Nobody else gets access until you invite them. Changes to the two copies stay separate.");
    const picker=clients?.length?clientPicker(stage,clients):null;
    button(stage,"Save private copy",async()=>{
      message("Saving and checking your files…");
      const result=await request("save",{plan,...clientRef(picker?.current())});
      message("");
      const dest=destination(result.slug);
      heading(result.changed?"Online copy has changed":"Saved online",result.changed?
        "A previous save of this draft has newer online edits. Both versions have been kept.":
        "Your private copy is ready. Continue there to share updates with your team.");
      const row=node(root,"div",undefined,"actions");
      link(row,"Open "+plan.type,dest,"primary");
      link(row,plan.type==="project"?"Share project":"Invite team",home+"/members/"+result.slug);
      if(!result.changed)window.opener?.postMessage({kind:"rudi.saved",slug:result.slug},PUBLIC_GALLERY);
    },"primary");
  }
  if(path[0]==="save"&&window.opener){
    const waiting=node(stage,"p","Waiting for the current draft…");
    window.addEventListener("message",function receive(event){
      if(event.origin!==PUBLIC_GALLERY||event.source!==window.opener||event.data?.kind!=="rudi.draft")return;
      window.removeEventListener("message",receive);
      review(event.data.plan);
    });
    window.opener.postMessage({kind:"rudi.ready"},PUBLIC_GALLERY);
    setTimeout(()=>{waiting.textContent="If the draft did not arrive, try Save online again from the original tab or import its JSON export."},4500);
  }else if(path[0]==="save"){
    node(stage,"p","The browser separated the sign-in tab. Try Save online again in the original tab, or use More → Export JSON there and import the file below.");
  }
  const details=node(root,"details");
  node(details,"summary","Import a .rudi.json file");
  const pick=node(details,"input");
  pick.type="file";pick.accept=".json";pick.setAttribute("aria-label","Import plan");
  pick.onchange=async()=>{
    try{
      const file=pick.files[0];
      if(!file||file.size>4100000)throw Error();
      const data=JSON.parse(await file.text());
      if(![1,2,3,4].includes(data.version)||(data.version===4)!==!!data.plan?.library?.taskLinks?.length||!["project","campaign","role"].includes(data.plan?.type))throw Error();
      review(data.plan);
      details.open=false;message("");
    }catch{message("Choose a valid .rudi.json export under 4.1 MB.",true)}
  };
  details.open=path[0]==="import";
}

function accountMenu(email,creator){
  const menu=document.querySelector("#accountMenu");
  const toggle=menu.querySelector("summary");
  const dialog=document.querySelector("#profileDialog");
  account.textContent=email;
  toggle.setAttribute("aria-label","Account menu for "+email);
  toggle.title=email;
  menu.hidden=false;
  document.querySelector("#profileEmail").textContent=email;
  document.querySelector("#profileRole").textContent=creator?"RUDI workspace owner":guestPortal?"Project guest":"RUDI workspace guest";
  function closeMenu(){
    menu.open=false;
    toggle.focus({preventScroll:true});
  }
  document.querySelector("#openProfile").onclick=()=>{
    closeMenu();
    dialog.showModal();
  };
  dialog.querySelector("button").onclick=()=>dialog.close();
  menu.querySelector("a")?.addEventListener("click",closeMenu);
  document.querySelector("#signOut").onclick=()=>{
    closeMenu();
    if(confirm("Sign out of all apps on RUDI’s Cloudflare Access account? Save your work in other tabs first.")){
      location.replace("/cdn-cgi/access/logout");
    }
  };
  menu.onkeydown=e=>{if(e.key==="Escape"&&menu.open)closeMenu()};
  menu.onfocusout=e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget))menu.open=false};
  document.addEventListener("click",e=>{if(!menu.contains(e.target))menu.open=false});
}

function signInTip(){
  const tip=document.createElement("div");
  tip.className="signInTip";
  node(tip,"span","You’re signed in. If Cloudflare asks for account membership next time, choose Email and select Send login code.").setAttribute("role","status");
  button(tip,"Dismiss",()=>tip.remove()).setAttribute("aria-label","Dismiss sign-in tip");
  root.before(tip);
}

async function start(){
  const recovered=location.search==="?__cf_access_message=membership_restricted"&&location.pathname===home;
  if(recovered)history.replaceState(null,"",home+location.hash);
  const saving=["import","save"].includes(path[0]);
  const data=await request(path.length?"identity":"list",saving?{withClients:true}:path.length?{}:{dashboard:true});
  const {email,creator}=data;
  if(guestPortal){
    document.title="Project invitation · RUDI Workforce";
    const brand=document.querySelector(".workspaceLink");
    brand.removeAttribute("href");
    brand.lastChild.textContent="Shared project";
    document.querySelector("#accountMenu a").remove();
  }
  accountMenu(email,creator);
  if(path[0]==="members")return members(path[1]);
  if(path[0]==="join"){
    heading(guestPortal?"Open your shared project":"Join a plan","Accept only if you expected an invitation for "+email+".");
    if(guestPortal)node(root,"p","This link works once. Bookmark the project after you open it.");
    return button(root,"Accept invitation",async()=>{
      const {slug}=await request("accept",{code:path[1]});
      location.replace(destination(slug));
    },"primary");
  }
  if(saving){
    if(!creator)return heading("RUDI pilot","Saving new plans is currently limited to the RUDI owner. Your draft remains in the original browser.");
    return saveScreen(data.clients);
  }
  if(data.workspaces)workspaceSwitcher(data.workspaces);
  if(creator||data.workspaces){
    const menu=document.querySelector("#accountMenu");
    const action=button(menu.querySelector(".accountOptions"),"Clients",()=>{
      menu.open=false;
      menu.querySelector("summary").focus();
      const dialog=panelFor("Clients");
      node(dialog,"p","Each client portal checks your sign-in and access before opening.");
      for(const space of data.workspaces??[])
        link(dialog,space.name,home+"/spaces/"+space.id,"workLine").rel="noreferrer";
      if(!data.workspaces?.length)node(dialog,"p","No connected client portals.");
    });
    menu.querySelector("#signOut").before(action);
  }
  dashboard(data);
  if(recovered)signInTip();
}
// Revalidate the session when restoring a private page from browser history.
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
start().catch(error=>{
  heading("Workspace unavailable",error.message);
  link(root,"Try again",location.href);
});
