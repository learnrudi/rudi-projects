// A direct window handshake keeps the plan out of URLs and the public site's network requests.
const workspaceAtPath=["https://rudi-projects.learnrudi.com","https://rudi.learnrudi.com"].includes(location.origin);
const workspaceHost=workspaceAtPath?location.origin:"https://workspace.learnrudi.com";
const workspaceAPI=workspaceHost+"/workspace";
const onlineHome=workspaceAtPath?workspaceAPI:workspaceHost+"/";
const publicStarter=gallery&&location.origin==="https://rudi-projects-demo.pages.dev";
let handoff,onlineCopy;
function beginTransfer(){
  if(plan.automation){
    storageMessage("Workflow runs stay with this local copy. Create the hosted workflow in the destination Operation.",true);
    return;
  }
  const child=window.open(workspaceAPI+"/save","_blank");
  if(!child){
    storageMessage("Allow the sign-in window or use More → Export JSON and import it in your workspace.",true);
    return;
  }
  handoff={child,draft:JSON.stringify(plan)};
  storageMessage("Finish saving in the sign-in tab. This browser keeps its own copy.");
}
if(publicStarter)window.addEventListener("message",event=>{
  if(!handoff||event.origin!==workspaceHost||event.source!==handoff.child)return;
  const {child,draft}=handoff;
  if(event.data?.kind==="rudi.ready"){
    child.postMessage({kind:"rudi.draft",plan:JSON.parse(draft)},workspaceHost);
  }else if(event.data?.kind==="rudi.saved"&&/^w-[a-f0-9]{64}$/.test(event.data.slug)){
    onlineCopy={draft,url:workspaceAPI+"/plans/"+event.data.slug};
    handoff=null;
    const changed=draft!==JSON.stringify(plan);
    storageMessage(changed?"Earlier copy saved. More recent edits are still local.":"Saved online. This tab is your separate browser copy.");
    onlineControls(false);
  }
});
function myPlans(){
  window.open(onlineHome,"_blank","noopener");
}
function inviteTeam(){
  window.open(location.pathname.replace("/plans/","/members/"),"_blank","noopener");
}
function onlineControls(start){
  const hosted=cloudflareProject&&location.origin===workspaceHost;
  if(guestPlan||!publicStarter&&!hosted)return;
  const accountLabel=publicStarter?"Sign in":"Workspace";
  let control=get("onlineAction");
  if(!control){
    control=button(get("moreActions").parentNode,"",accountLabel,()=>control.run());
    control.id="onlineAction";
    get("accessSettings").before(control);
    const menu=get("moreActions").querySelector(".commands");
    const entry=action(menu,hosted?"All initiatives":accountLabel,hosted?()=>window.open(onlineHome+"#portfolio","_blank","noopener"):myPlans,"workspaceHome");
    controlIcon(entry,"workspace");
    menu.prepend(entry);
  }
  const saved=onlineCopy&&onlineCopy.draft===JSON.stringify(plan);
  const owner=onlinePlan&&document.body.dataset.projectRole==="owner";
  const home=start||hosted&&!owner;
  const label=home?accountLabel:owner?(plan.type==="project"?"Share project":"Invite team"):saved?"Open online":"Save online";
  control.textContent=label;
  control.hidden=!!previewSession&&!previewSession.hosted;
  control.title=publicStarter&&!home&&!saved?"RUDI Workspace · Sign in to save a private copy":label;
  control.setAttribute("aria-label",label);
  control.run=home?myPlans:owner?inviteTeam:saved?()=>window.open(onlineCopy.url,"_blank","noopener"):beginTransfer;
}
