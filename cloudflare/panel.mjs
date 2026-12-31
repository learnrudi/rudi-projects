import {companyLabel as slug,customerDraft,validCompanyLabel,organizationResources} from "./onboarding.mjs";

const field=id=>document.getElementById(id);
const value=id=>field(id).value.trim();
const key=location.hash.slice(1);
history.replaceState(null,"","/");
const headers={"X-Launch-Session":key,"Content-Type":"application/json"};
const people=(id,role)=>value(id).split(/[,\n]+/).map(s=>s.trim()).filter(Boolean).map(email=>({email,role}));
const note=(id,text)=>{field(id).textContent=text};
let original,scope,logo="",loading=false,snapshot="",snapshotMonth="",reading=false;
const selected=id=>Array.from(field(id).querySelectorAll("input:checked"),el=>el.value);
function options(){
  return {snapshot,brief:value("brief"),tabs:selected("startTabs"),
    tasks:selected("tasks"),people:selected("people"),files:selected("files")};
}
function choices(plan){
  const box=field("approval");
  box.replaceChildren();
  for(const [id,label,items] of [
    ["tasks","Activities",plan?.tasks?.map(t=>[t.id,t.group+" · "+t.name])],
    ["people","Team",plan?.team?.filter(m=>m.type==="human").map(m=>[m.name,m.name+" · "+m.role])],
    ["files","PDFs",plan?.library?.items?.filter(f=>f.filename?.toLowerCase().endsWith(".pdf")).map(f=>[f.id,f.title+" · "+f.filename])]
  ]){
    const section=document.createElement("details"),summary=document.createElement("summary");
    section.id=id;
    section.hidden=!items?.length;
    section.append(summary);
    const update=()=>{summary.textContent=label+" · "+selected(id).length+" of "+items.length+" approved"};
    box.append(section);
    for(const [key,text] of items??[]){
      const row=document.createElement("label"),input=document.createElement("input");
      input.type="checkbox";
      input.value=key;
      input.oninput=update;
      row.append(input,document.createTextNode(text));
      section.append(row);
    }
    if(items?.length)update();
  }
}
choices();
field("snapshot").onchange=async()=>{
  const file=field("snapshot").files[0];
  snapshot="";
  choices();
  reading=!!file;
  field("review").checked=false;
  render();
  if(!file)return;
  try{
    if(file.size>4100000)throw Error();
    const raw=await file.text();
    if(file!==field("snapshot").files[0])return;
    const data=JSON.parse(raw);
    if(![1,2,3,4,5,8,10].includes(data.version)||data.plan?.automation||
        (data.version===10)!==!!data.plan?.tasks?.some(t=>t.retired||t.priority||t.retirementHistory)||
        (data.version<10&&(data.version===8)!==!!(data.plan?.tasks?.some(t=>t.sourceLabels)||data.plan?.library?.taskLinks?.some(l=>l.source)))||
        (data.version<6&&(data.version===5)!==!!data.plan?.connections)||
        (data.version<5&&(data.version===4)!==!!data.plan?.library?.taskLinks?.length)||data.plan?.type!=="project")throw Error();
    choices(data.plan);
    snapshot=raw;
    field("month").value=snapshotMonth=data.plan.month;
    field("review").checked=false;
    reading=false;
    render();
  }catch{
    field("snapshot").value="";
    choices();
    reading=false;
    render();
    note("warning","Choose a valid RUDI Project export up to 4.1 MB.");
  }
};

field("applyDraft").onclick=()=>{
  try{
    const {draft}=customerDraft(JSON.parse(value("draft")));
    if((value("project")||value("viewers")||value("contributors")||value("brief")||logo||snapshot)&&
      !confirm("Replace the current form, including members and attachments, with the reviewed settings?"))return;
    field("inputs").form.reset();
    snapshot=logo=snapshotMonth="";
    reading=false;
    choices();
    field("mode").value=draft.mode==="portal"?"portal":"create";
    field("initiative").value=draft.mode==="campaign"?"campaign":"project";
    field("hostStyle").value="short";
    for(const id of ["client","project","month"])field(id).value=draft[id];
    field("owner").value=original;
    field("loadDraft").open=false;
    note("draftError","");
    note("status","Settings loaded. Review the owner and access before launching.");
    render();
  }catch(err){note("draftError",err instanceof SyntaxError?"Paste the complete setup text from Clients.":err.message)}
};

// The session can look up only the selected slug. Ignore late replies when
// the operator changes the organization while the lookup is in flight.
let lookup;
function resources(client){
  if(client.length<2)return lookup=undefined;
  if(client===lookup?.client)return lookup;
  const current=lookup={client};
  if(client==="rudi")return Object.assign(current,{registered:true,...organizationResources(client,"projects")});
  fetch("/resources/"+client,{headers}).then(async response=>{
    const result=await response.json();
    if(!response.ok)throw Error(result.message);
    Object.assign(current,result);
  }).catch(error=>{current.error=error.message}).finally(()=>{
    if(current===lookup)render();
  });
  return current;
}

function render(){
  const client=slug(value("client")),project=slug(value("project"));
  const names=resources(client);
  const pending=client.length>=2&&!names?.worker;
  const portal=value("mode")==="portal",newClient=portal||value("mode")==="create";
  const pilot=client==="rudi";
  const registered=!pilot&&names?.registered;
  if(registered&&!newClient)field("hostStyle").value=names.short?"short":"legacy";
  field("hostStyle").disabled=Boolean(registered&&!newClient);
  const short=!pilot&&value("hostStyle")==="short";
  const host=(short?client:client+"-projects")+".learnrudi.com";
  const eligible=scope===client&&short&&!portal&&!pilot&&names?.worker===client+"-workspace";
  field("folderOption").hidden=!eligible;
  field("folderInfo").hidden=eligible;
  if(!eligible)field("folders").checked=false;
  const campaign=!pilot&&!portal&&value("initiative")==="campaign";
  note("folderPath","Reuse the client’s existing directory and add missing v2 folders. Link workspace/initiatives/"+
    (campaign?"campaigns/":"projects/")+(project||"…")+"/ to the online plan. No files are moved or uploaded.");
  field("typeChoice").hidden=pilot||portal;
  field("hostChoice").hidden=pilot;
  field("setupHint").hidden=!campaign;
  note("setupHint","The owner can manage prospects, sequences and pipeline. Contributors edit shared tasks. Nothing is sent.");
  note("kind",campaign?"Outreach campaign":portal?"Read-only portal":"Private project");
  note("domain",client?host:"—");
  note("save",campaign?"Launch campaign":portal?"Launch portal":"Launch project");
  field("portalSettings").hidden=!portal;
  field("writers").hidden=field("preset").hidden=portal;
  field("brief").required=portal;
  field("month").readOnly=portal&&!!snapshot;
  field("viewerAddress").hidden=!portal;
  if(snapshot&&portal)field("month").value=snapshotMonth;
  note("viewerAddress","Viewer page · https://"+host+"/"+project+"/");
  note("viewerNote",portal?"Enter at least one viewer. Each starts with the selected tabs.":"Start with standard tabs and files. Owners share additional tabs in Team.");
  const action=names?.registered?"Reuse ":"Create ";
  const contributors=portal?[]:people("contributors","contributor");
  const viewers=people("viewers","viewer");
  field("owner").readOnly=pilot||portal;
  if((pilot||portal)&&original)field("owner").value=original;
  field("members").hidden=pilot;
  const custom=portal||Boolean(value("accent")||logo);
  field("sample").classList.toggle("standard",!custom);
  field("brand").hidden=!custom||!!logo;
  field("mark").hidden=custom&&!logo;
  field("mark").src=logo||document.querySelector(".identity img").src;
  const accent=portal?value("accentColor"):value("accent");
  field("sample").style.backgroundColor=portal?value("headerColor"):"";
  document.documentElement.style.setProperty("--accent",portal?value("headerColor"):accent||"#116c62");
  note("brand",value("client")||"Client");
  note("title",value("project")||"Project");
  note("address",client&&project?"https://"+host+"/projects/"+project:"Enter a client and project name");
  for(const [id,key] of [["worker","worker"],["db","database"],["bucket","bucket"]])
    note(id,names?.worker?action+names[key]:"—");
  field("repoHint").hidden=!newClient||!names?.worker||names.registered;
  note("repository",names?.worker??"");
  note("lead",value("owner")||"Enter the owner’s email");
  note("rights",pilot?"RUDI pilot · Owner only":portal?viewers.length+" viewers · "+selected("startTabs").join(", "):contributors.length+" contributors · "+viewers.length+" viewers");
  note("roster",pilot?"":contributors.concat(viewers).map(person=>person.email+" · "+person.role).join("\n"));
  const warning=scope&&client!==scope?"Select the organization open in this workspace.":
    field("folders").checked&&project.length>64?"Choose a folder ID of at most 64 characters.":
    pending?(names.error||"Checking the local registration…"):
    registered&&names.short!==short?"Select the address used at first launch.":
    !newClient&&client.length>=2&&!names?.registered?"No local registration found. Check the client name.":
    short&&(!validCompanyLabel(client)||/^xn--/i.test(value("client")))?"Choose a valid, non-reserved organization address.":
    portal&&reading?"Reading project…":
    portal&&(!viewers.length||!selected("startTabs").length||!value("brief"))?"Add a client brief, starting tabs and at least one viewer.":
    pilot&&(newClient||value("client")!=="RUDI")?"Use the existing RUDI workspace.":
    pilot&&project==="building-rudi-projects"?"The original pilot is protected. Choose another name.":
    client.length<2||project.length<2?"Choose names with at least two URL characters.":"";
  note("warning",value("project")?warning:"");
  field("review").disabled=pending;
  field("save").disabled=!original||loading||!!warning||!field("review").checked;
  return {...(eligible&&field("folders").checked?{clientFolders:true}:{}),
    client:value("client"),project:value("project"),accent,action:value("mode"),reviewedWorker:names?.worker,
    ...(short?{companySubdomain:client}:{}),...(campaign?{initiativeType:"campaign"}:{}),
    ...(portal?{portal:options(),header:value("headerColor")}:{}),
    ownerName:value("name"),owner:value("owner"),members:pilot?[]:contributors.concat(viewers),logo,month:value("month")};
}

field("inputs").oninput=event=>{
  field("review").checked=false;
  if(event.target===field("mode"))field("hostStyle").value=value("mode")==="reuse"?"legacy":"short";
  if(event.target===field("client")&&slug(value("client"))!=="rudi"&&field("owner").readOnly&&value("mode")!=="portal"){
    field("owner").value="";
    field("name").value="";
  }
  render();
};
field("folders").oninput=()=>{field("review").checked=false;render()};
field("review").onchange=render;
field("logo").onchange=async()=>{
  const file=field("logo").files[0];
  field("mark").hidden=true;
  logo="";
  render();
  if(!file)return;
  if(file.size>262144||file.type!=="image/png"){
    field("logo").value="";
    return note("warning","Use a PNG file up to 256 KB.");
  }
  const reader=new FileReader();
  reader.onload=()=>{
    if(file!==field("logo").files[0])return;
    field("mark").src=logo=reader.result;
    field("mark").hidden=false;
    field("review").checked=false;
    render();
  };
  reader.readAsDataURL(file);
};

field("setup").onsubmit=async event=>{
  event.preventDefault();
  const input=render();
  if(field("save").disabled)return;
  loading=true;
  field("folders").disabled=field("inputs").disabled=field("review").disabled=field("save").disabled=true;
  note("status","Checking Cloudflare resources, membership and sign-in…");
  try{
    const response=await fetch("/launch",{method:"POST",headers,body:JSON.stringify(input)});
    const result=await response.json();
    if(!response.ok)throw Error(result.message);
    if(result.url!==field("address").textContent)throw Error("The returned address differs from the preview.");
    if(result.viewerURL)note("viewerAddress","Viewer page · "+result.viewerURL);
    if(result.folder)note("folderPath","Connected · "+result.folder);
    note("status",result.existing?"Already live · Verified existing initiative":"Live · Sign-in required");
    note("result",input.initiativeType==="campaign"?"Open campaign ↗":"Open project ↗");
    field("result").href=result.url;
    field("result").hidden=false;
    field("save").hidden=true;
  }catch(error){
    loading=false;
    field("folders").disabled=field("inputs").disabled=field("review").disabled=field("review").checked=false;
    note("status","Launch paused. Check the details before retrying.");
    note("warning",error.message);
  }
};

try{
  const response=await fetch("/operator",{headers});
  if(!response.ok)throw Error();
  const operator=await response.json();
  original=operator.email;
  scope=operator.scope;
  field("month").value=new Date().toISOString().slice(0,7);
  field("inputs").disabled=false;
  note("status","");
  render();
}catch{note("status","This session is unavailable. Reopen the launcher on the operator Mac.")}
