const planLabel=p=>p.clientName?p.clientName+" / "+p.name:p.name;
const account=document.querySelector("#account");
const root=document.querySelector("main");
const statusBox=document.querySelector("#message");
const labels={owner:"Owner",viewer:"View only",contributor:"Contributor"};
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

function accountMenu(email,creator,role){
  const menu=document.querySelector("#accountMenu");
  const toggle=menu.querySelector("summary");
  const dialog=document.querySelector("#profileDialog");
  account.textContent=email;
  const identity=document.createElement("span");
  identity.className="menuIdentity";
  identity.textContent=email;
  menu.querySelector(".accountOptions").prepend(identity);
  toggle.setAttribute("aria-label","Account menu for "+email);
  toggle.title=email;
  menu.hidden=false;
  document.querySelector("#profileEmail").textContent=email;
  document.querySelector("#profileRole").textContent=role??(creator?"Workspace owner":guestPortal?"Project guest":"Workspace guest");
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
