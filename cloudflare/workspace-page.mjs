// The two Access audiences have separate paths. Guests see only their own accepted grants and invitation.
const guestPortal=location.pathname.startsWith("/shared/");
const home=guestPortal?"/shared":"/workspace";
const landing=["workspace.learnrudi.com","staging.workspace.learnrudi.com","localhost","127.0.0.1"].includes(location.hostname)?"/":home;
if(landing!==home){
  document.querySelector(".workspaceLink").href=landing;
  document.querySelector("#accountMenu a").href=landing+"#settings";
}
const path=location.pathname.slice(home.length).split("/").filter(Boolean);
const destination=slug=>home+"/plans/"+slug;
async function request(action,fields={}){
  if(guestPortal&&action==="list")action="sharedPortfolio";
  const res=await fetch(home+"/api",{...sameOriginPost,credentials:"same-origin",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...fields})})
    .catch(()=>{throw Error("Connection interrupted. Sign in again or retry. Your local draft is safe.")});
  const body=await res.json().catch(()=>null);
  if(body?.reason==="duplicateChoice")throw Error("That name is already available. Reload Settings for the latest list.");
  if(body?.reason==="invalidChoice")throw Error("Enter a short name, up to 60 characters.");
  if(res.status===409&&body?.reason==="reviewTeam")return body;
  if(body?.reason==="directoryChanged")throw Error("Check the role and supervisor. Reload Team if the initiative or profile changed.");
  if(body?.reason==="unitChanged")throw Error("The assignment or settings changed. Reload and try again.");
  if(body?.reason==="retirementChanged")throw Error("The initiative, successor or related work changed. Reload and review again.");
  if(body?.reason==="statusChanged")throw Error("This initiative changed. Reload and check its status before trying again.");
  if(body?.reason==="unitInput")throw Error("Use a valid business unit name or selection.");
  if(body?.reason==="duplicateUnit")throw Error("This business unit already exists.");
  if(body?.reason==="invalidProfile")throw Error("Check your name, title and profile photo.");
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
    const label=plan.type==="role"?"operation":plan.type;
    node(stage,"small",label);
    node(stage,"h2",plan.name);
    node(stage,"p",plan.tasks.length+" tasks · "+plan.team.length+" team members · "+(plan.library?.items?.length||0)+" documents");
    node(stage,"p","This includes all tabs and files. Nobody else gets access until you invite them. Changes to the two copies stay separate.");
    const picker=clients?.length?clientPicker(stage,clients):null;
    const choices=node(stage,"div");
    let selectors=[];
    button(stage,"Save private copy",async()=>{
      message("Saving and checking your files…");
      if(selectors.some(s=>!s.pick.value)){
        message("Choose an existing profile or confirm a separate identity for each match.");
        return;
      }
      const teamChoices=selectors.map(({name,pick})=>({name,profileId:pick.value==="separate"?null:pick.value}));
      const result=await request("save",{plan,...(teamChoices.length?{teamChoices}:{}),...clientRef(picker?.current())});
      if(result.reason==="reviewTeam"){
        message("Review the matching profiles, then save again.");
        choices.replaceChildren();
        node(choices,"p","Reuse a verified profile across initiatives. Roles, supervision and settings stay on this plan.");
        selectors=result.pending.map(({name,type,matches})=>{
          const label=node(choices,"label",name+" · "+(type==="agent"?"AI agent":"Person"));
          const pick=node(label,"select");
          pick.setAttribute("aria-label","Profile for "+name);
          pick.add(new Option("Choose a profile",""));
          for(const match of matches)if(match.name===name)pick.add(new Option(match.name+" · "+match.initiative+" · "+match.id.slice(0,8),match.id));
          pick.add(new Option("This is a different "+(type==="agent"?"agent":"person"),"separate"));
          return {name,pick};
        });
        return;
      }
      message("");
      const dest=destination(result.slug);
      heading(result.changed?"Online copy has changed":"Saved online",result.changed?
        "A previous save of this draft has newer online edits. Both versions have been kept.":
        "Your private copy is ready. Continue there to share updates with your team.");
      const row=node(root,"div",undefined,"actions");
      link(row,"Open "+label,dest,"primary");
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
      if(![1,2,3,4,5,8,10].includes(data.version)||data.plan?.automation||
        (data.version===10)!==!!data.plan?.tasks?.some(t=>t.retired||t.priority||t.retirementHistory)||
        (data.version<10&&(data.version===8)!==!!(data.plan?.tasks?.some(t=>t.sourceLabels)||data.plan?.library?.taskLinks?.some(l=>l.source)))||
        (data.version<6&&(data.version===5)!==!!data.plan?.connections)||
        (data.version<5&&(data.version===4)!==!!data.plan?.library?.taskLinks?.length)||!["project","campaign","role"].includes(data.plan?.type))throw Error();
      review(data.plan);
      details.open=false;message("");
    }catch{message("Choose a valid .rudi.json export under 4.1 MB.",true)}
  };
  details.open=path[0]==="import";
}

function signInTip(){
  const tip=document.createElement("div");
  tip.className="signInTip";
  node(tip,"span","You’re signed in. If Cloudflare asks for account membership next time, choose Email and select Send login code.").setAttribute("role","status");
  button(tip,"Dismiss",()=>tip.remove()).setAttribute("aria-label","Dismiss sign-in tip");
  root.before(tip);
}

function workspacePortfolio(plans,ownerChart){
  if(plans.length<2)return false;
  const chart=ownerChart&&!plans.some(p=>p.role!=="owner"&&p.scheduleTab==="gantt")?home+"/portfolio":null;
  return {chart,loadLibrary:()=>request("portfolioLibrary")};
}

async function start(){
  const recovered=location.search==="?__cf_access_message=membership_restricted"&&location.pathname===landing;
  if(recovered)history.replaceState(null,"",landing+location.hash);
  const saving=["import","save"].includes(path[0]);
  if(guestPortal&&path[0]==="portfolio"){
    const data=await request("sharedPortfolio");
    document.querySelector(".workspaceLink").href="/shared/portfolio";
    document.querySelector("#accountMenu a").href="#settings";
    accountMenu("Shared access",false,"Shared access");
    if(!location.hash)history.replaceState(null,"","#portfolio");
    return dashboard(data,{examples:false,portal:true,portfolioView:workspacePortfolio});
  }
  const data=await request(path.length?"identity":"list",saving?{withClients:true}:path.length?{}:{dashboard:true});
  const {email,creator}=data;
  if(guestPortal){
    document.title="Initiative invitation · RUDI Workspace";
    const brand=document.querySelector(".workspaceLink");
    brand.removeAttribute("href");
    document.querySelector("#accountMenu a").remove();
  }
  accountMenu(email,creator);
  if(path[0]==="members")return members(path[1]);
  if(path[0]==="join"){
    heading(guestPortal?"Open your shared initiative":"Join an initiative","Accept only if you expected an invitation for "+email+".");
    if(guestPortal)node(root,"p","This link works once. Bookmark the initiative after you open it.");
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
  enablePersonalCard();
  dashboard(data,{progress:creator?monitorOwnerActivity:undefined,portfolioView:workspacePortfolio});
  if(recovered)signInTip();
}
// Revalidate the session when restoring a private page from browser history.
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
start().catch(error=>{
  heading("Workspace unavailable",error.message);
  link(root,"Try again",location.href);
});
