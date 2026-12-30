// Use a fixed sample date so milestones and overdue work stay meaningful.
const demoDate="2027-01-13";
const PUBLIC_GALLERY="";
const home=document.querySelector(".demoLogin").origin+"/workspace";
const samples=JSON.parse(document.getElementById("exampleData").textContent);
// A single browser-local demo membership owns explicit profile links. Do
// not copy it to a hosted save or infer a relationship from a matching name.
const profileKey=slug=>"rudi-demo:profile:"+slug;
const demoMemberKey="rudi-demo:organization:sample";
function demoMember(){
  try{
    const saved=JSON.parse(localStorage.getItem(demoMemberKey));
    if(saved?.account==="local"&&saved.links&&typeof saved.links==="object"&&!Array.isArray(saved.links))return saved;
  }catch{ /* Storage may be unavailable. */ }
  return {account:"local",links:{}};
}
labels.local="This browser";

function demoProfile(slug,team){
  let name=["project","campaign"].includes(slug)?"Alex Rivera":"";
  try{name=demoMember().links[slug]??localStorage.getItem(profileKey(slug))??name}catch{ /* Storage is optional. */ }
  return team.find(m=>m.type==="human"&&m.name===name)?.name;
}

function demoSummary({source,path,slug}){
  const {name,type,team,tasks}=source;
  const me=demoProfile(slug,team);
  const original=samples.find(p=>p.type===slug);
  const sameRoster=original&&team.every((m,i)=>m.name===original.team[i]?.name);
  const reports=new Set(team.filter(m=>me&&m.supervisor===me).map(m=>m.name));
  const work=tasks.map(({id,name,start,end,status,kind,assignee})=>{
    const names=(assignee||"").split(",").map(s=>s.trim());
    const mine=names.includes(me)?"direct":names.some(n=>reports.has(n))?"supervised":undefined;
    return {id,name,start,end,status,kind,assignee,mine};
  });
  const done=work.filter(t=>t.status==="Done").length;
  const libraryVisible=!(source.tabs??[]).some(tab=>tab.id==="library"&&!tab.visible);
  const library=libraryVisible?(source.library?.items??[]).map(({title})=>({title})):undefined;
  return {slug,path,name,type,role:"local",me,teamVisible:true,scheduleVisible:true,library,
    demoGantt:!(source.tabs??[]).some(tab=>tab.id==="gantt"&&!tab.visible),
    planRevision:sameRoster?"sample":undefined,
    team:team.map(m=>sameRoster&&m.name==="Alex Rivera"?{...m,identity:"sample-alex"}:m),
    tasks:work,done,total:work.length,finish:type==="role"?null:bounds(source)[1],
    edited_at:source.tasks.flatMap(t=>t.comments??[]).map(c=>c.at).sort().at(-1)};
}

function demoSettings(parent,plans){
  node(parent,"h2","My work","groupTitle");
  node(parent,"p","Choose whose tasks and AI teammates appear in My work for each initiative. These choices stay in this browser.");
  for(const p of plans){
    const row=node(parent,"div",undefined,"accessRow accessGrid");
    link(row,p.name,p.path);
    const select=node(row,"select");
    select.setAttribute("aria-label","My work for "+p.name);
    select.add(new Option("No profile",""));
    for(const member of p.members)if(member.type==="human")select.add(new Option(member.name,member.name));
    select.value=p.me??"";
    select.onchange=()=>{
      try{
        const member=demoMember();
        member.links[p.slug]=select.value;
        localStorage.setItem(demoMemberKey,JSON.stringify(member));
        location.reload();
      }catch{
        select.value=p.me??"";
        message("Browser storage is unavailable. Your profile choice could not be saved.",true);
      }
    };
  }
  node(parent,"h2","About this demo","groupTitle");
  node(parent,"p","These examples use fictional data from January 2027. Edits stay in this browser. Open an initiative and choose Save online to review a private copy before saving.");
  link(parent,"Explore examples","/?examples");
  if(hasOriginalDraft())link(parent,"Resume original browser draft","/#draft","resumeDraft");
  node(parent,"p","Sign in to your private workspace to manage access, import a plan or invite people.");
}

function demoSnapshot(){
  return {creator:true,portfolio:"/portfolio",plans:demoEntries(samples).map(demoSummary)};
}

const local={
  settings:demoSettings,today:demoDate,read:demoSnapshot,
  countNote:"Sample data for January 13, 2027. Edits stay in this browser."
};
function demoPortfolio(plans,chart){
  return {chart};
}
const personal=new URLSearchParams(location.search).has("personal");
demoSpaceSwitch(document.querySelector(".demoIdentity"),personal);
if(personal)personalDashboard();
else dashboard(demoSnapshot(),{examples:false,local,portfolioView:demoPortfolio});
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload()});
