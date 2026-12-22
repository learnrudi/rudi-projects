// This page is served only after Access verifies the workspace audience.
const home="/workspace";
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
  const res=await fetch(home+"/api",{method:"POST",redirect:"error",credentials:"same-origin",mode:"same-origin",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...fields})})
    .catch(()=>{throw Error("Connection interrupted. Sign in again or retry. Your local draft is safe.")});
  const body=await res.json().catch(()=>null);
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

function saveScreen(){
  heading("Save online","Review the plan before saving it to your private RUDI workspace. Your original stays in this browser.");
  const stage=node(root,"section");
  function review(plan){
    stage.replaceChildren();
    node(stage,"small",plan.type);
    node(stage,"h2",plan.name);
    node(stage,"p",plan.tasks.length+" tasks · "+plan.team.length+" team members · "+(plan.library?.items?.length||0)+" documents");
    node(stage,"p","This includes all tabs and files. Nobody else gets access until you invite them. Changes to the two copies stay separate.");
    button(stage,"Save private copy",async()=>{
      message("Saving and checking your files…");
      const result=await request("save",{plan});
      message("");
      const dest=destination(result.slug);
      heading(result.changed?"Online copy has changed":"Saved online",result.changed?
        "A previous save of this draft has newer online edits. Both versions have been kept.":
        "Your private copy is ready. Continue there to share updates with your team.");
      const row=node(root,"div",undefined,"actions");
      link(row,"Open "+plan.type,dest,"primary");
      link(row,"Invite team",home+"/members/"+result.slug);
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
      if(data.version!==1||!["project","campaign","role"].includes(data.plan?.type))throw Error();
      review(data.plan);
      details.open=false;message("");
    }catch{message("Choose a valid .rudi.json export under 4.1 MB.",true)}
  };
  details.open=path[0]==="import";
}

function showLink(parent,code){
  const box=node(parent,"div",undefined,"share");
  const input=node(box,"input");
  input.value=location.origin+home+"/join/"+code;
  input.readOnly=true;
  input.setAttribute("aria-label","Invitation link");
  input.onclick=()=>input.select();
  button(box,"Copy link",async()=>{
    try{await navigator.clipboard.writeText(input.value);message("Link copied. Share it with the invited person.")}
    catch{input.select();message("Copy the selected invitation link.")}
  });
}

async function members(slug){
  const data=await request("members",{slug});
  heading("Invite team","Only the invited email can accept. New sign-ins start with all available tabs and files. Contributors can edit the schedule. Choose tabs before sending the link.");
  link(root,"← "+data.name,destination(slug));
  link(root,"Manage tab access",destination(slug)+"#permissions");
  const form=node(root,"form");
  const email=node(form,"input");
  email.type="email";email.required=true;email.placeholder="name@"+data.domain;
  email.setAttribute("aria-label","Teammate email");
  const role=node(form,"select");
  role.setAttribute("aria-label","Permission");
  for(const key of ["viewer","contributor"])node(role,"option",labels[key]).value=key;
  const send=node(form,"button","Create link","primary");
  form.onsubmit=async event=>{
    event.preventDefault();send.disabled=true;
    try{
      await request("invite",{slug,email:email.value,role:role.value});
      await members(slug);
      message("Share the link with "+email.value+". It expires in seven days. No email was sent.");
    }catch(error){message(error.message,true)}finally{send.disabled=false}
  };
  node(root,"h2","Invitations and members");
  if(!data.members.length)node(root,"p","Only you have access.");
  for(const m of data.members){
    const group=node(root,"section");
    const row=node(group,"div",undefined,"row");
    const identity=node(row,"div");
    node(identity,"b",m.email);
    const pending=m.state==="pending";
    const expired=pending&&m.expires<=Date.now();
    node(identity,"p",labels[m.role]+" · "+(expired?"Expired":pending?"Pending":"Joined"));
    button(row,pending?"Revoke":"Remove",async()=>{
      if(!confirm("Remove access for "+m.email+"?"))return;
      await request("revoke",{slug,email:m.email,code:m.code});
      await members(slug);
      message("Access removed.");
    });
    if(pending&&!expired)showLink(group,m.code);
  }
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
  document.querySelector("#profileRole").textContent=creator?"RUDI workspace owner":"RUDI workspace guest";
  function closeMenu(){
    menu.open=false;
    toggle.focus({preventScroll:true});
  }
  document.querySelector("#openProfile").onclick=()=>{
    closeMenu();
    dialog.showModal();
  };
  dialog.querySelector("button").onclick=()=>dialog.close();
  menu.querySelector("a").onclick=closeMenu;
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
  const {email,creator,plans}=await request(path.length?"identity":"list");
  accountMenu(email,creator);
  if(path[0]==="members")return members(path[1]);
  if(path[0]==="join"){
    heading("Join a plan","Accept only if you expected an invitation for "+email+".");
    return button(root,"Accept invitation",async()=>{
      const {slug}=await request("accept",{code:path[1]});
      location.replace(destination(slug));
    },"primary");
  }
  if(["import","save"].includes(path[0])){
    if(!creator)return heading("RUDI pilot","Saving new plans is currently limited to the RUDI owner. Your draft remains in the original browser.");
    return saveScreen();
  }
  dashboard(plans,creator);
  if(recovered)signInTip();
}
// Revalidate the session when restoring a private page from browser history.
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
start().catch(error=>{
  heading("Workspace unavailable",error.message);
  link(root,"Try again",location.href);
});
