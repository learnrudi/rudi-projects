// Bundled with the private workspace page. Links always use the server's partition.
const planKinds={project:"Projects",campaign:"Campaigns",role:"Roles"};
const planHref=p=>p.original?"/projects/"+p.slug:destination(p.slug);
const dayLabel=value=>value?new Date(value+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"Ongoing";
const updatedLabel=value=>value?new Date(value).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"—";
const countLabel=(count,label)=>count+" "+label+(count===1?"":"s");

function newPlanLink(el,kind){
  const draftUrl=()=>PUBLIC_GALLERY+"/?draft="+crypto.randomUUID()+"&new="+kind;
  const a=link(el,"New "+kind,draftUrl());
  a.title="Start a browser draft and choose Save online to add it here";
  a.onclick=()=>{a.href=draftUrl()};
  return a;
}
function creationMenu(parent,kind){
  const actions=node(parent,"div",undefined,"createActions");
  const upload=link(actions,"Import",home+"/import");
  node(upload,"span"," plan","importSuffix");
  upload.setAttribute("aria-label","Import plan");
  if(kind)return newPlanLink(actions,kind);
  const menu=node(actions,"details",undefined,"createMenu");
  node(menu,"summary","+ New");
  const options=node(menu,"div");
  for(const type of Object.keys(planKinds))newPlanLink(options,type);
  menu.onkeydown=e=>{
    if(e.key==="Escape"){menu.open=false;menu.querySelector("summary").focus()}
  };
  menu.onfocusout=e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget))menu.open=false};
}
function planSummary(parent,plans,kind){
  const stats=node(parent,"div",undefined,"summaryLine");
  const sum=key=>plans.reduce((n,p)=>n+p[key],0);
  const done=sum("done"),total=sum("total"),blocked=sum("blocked");
  if(!kind)node(stats,"span",countLabel(plans.length,"plan"));
  node(stats,"span",done+" of "+total+" tasks done");
  if(blocked)node(stats,"span",blocked+" blocked","blocked");
}
// Headings share their grid with the clickable rows. Fields that wrap on
// narrow screens carry their label with them.
function listHead(parent,layout,titles){
  const head=node(parent,"div",undefined,"listLabels "+layout);
  for(const title of titles)node(head,"span",title);
  return head;
}
function detail(parent,label,text,cls){
  const cell=node(parent,"span",undefined,cls);
  node(cell,"span",label+" · ","phoneLabel");
  node(cell,"span",text);
  return cell;
}
function planRow(list,p,kind){
  const row=link(list,"",planHref(p),"planRow planGrid");
  const title=node(row,"strong",p.name,"planName");
  if(p.clientName)node(title,"span",p.clientName,"planClient");
  const meta=node(row,"div",undefined,"planMeta");
  if(!kind)detail(meta,"Type",p.type[0].toUpperCase()+p.type.slice(1));
  detail(meta,"Access",labels[p.role]);
  const progress=node(row,"div",undefined,"completion");
  if(p.total){
    const bar=node(progress,"progress");
    bar.max=p.total;
    bar.value=p.done;
    bar.setAttribute("aria-label","Completed tasks");
    node(progress,"span",p.done+" / "+p.total);
  }else node(progress,"span","No tasks");
  const dates=node(row,"div",undefined,"planDates");
  detail(dates,"Finish",dayLabel(p.finish),"finish");
  detail(dates,"Updated",updatedLabel(p.edited_at),"changed");
  node(row,"span","→","arrow").setAttribute("aria-hidden","true");
}
function planList(parent,plans,kind,creator,top){
  if(!plans.length){
    const empty=node(parent,"section",undefined,"empty");
    const label=kind?planKinds[kind].toLowerCase():"plans";
    node(empty,"h2","No "+label+" yet");
    node(empty,"p",creator?"Start a new "+(kind||"plan")+" and choose Save online, or import a .rudi.json file.":"Plans appear here after you accept a team invitation.");
    link(empty,"Explore examples ↗",PUBLIC_GALLERY+"/");
    return;
  }
  const tools=kind?top:node(parent,"div",undefined,"listTools");
  if(!kind)node(tools,"h2","All plans");
  const search=node(tools,"input",undefined,"planSearch");
  search.type="search";
  search.placeholder="Search";
  search.setAttribute("aria-label","Search "+(kind?planKinds[kind].toLowerCase():"plans"));
  const list=node(parent,"div",undefined,"planList");
  const fields=listHead(list,"planGrid",["Name",...(kind?[]:["Type"]),"Access","Tasks done","Finish","Updated"]);
  const rows=node(list,"div");
  const status=node(list,"p");
  status.setAttribute("role","status");
  search.oninput=()=>{
    rows.replaceChildren();
    const query=search.value.toLowerCase().trim();
    for(const p of plans)if(planLabel(p).toLowerCase().includes(query))planRow(rows,p,kind);
    fields.hidden=!rows.childElementCount;
    status.hidden=!!rows.childElementCount;
    status.textContent=status.hidden?"":"No matches. Try a different name.";
  };
  search.oninput();
}
function upcoming(parent,plans){
  const next=plans.filter(p=>p.nextTask).sort((a,b)=>a.nextTask.due.localeCompare(b.nextTask.due));
  if(!next.length)return;
  const today=new Date();
  const day=new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const group=node(parent,"div",undefined,"nextTasks");
  node(group,"h2","Next due by plan");
  listHead(group,"dueGrid",["Task","Plan","Due"]);
  for(const p of next){
    const {name,due,id}=p.nextTask;
    const row=link(group,"",planHref(p)+"#task-"+id,"dueRow dueGrid");
    node(row,"strong",name);
    detail(row,"Plan",planLabel(p),"duePlan");
    const when=due===day?"Today":dayLabel(due);
    node(row,"span",due<day?"Overdue · "+when:when,due<day?"overdue":"due");
  }
}

function teamDirectory(parent,plans){
  const profiles=new Map();
  for(const plan of plans)for(const person of plan.team){
    const key=JSON.stringify([person.type,person.name]);
    if(!profiles.has(key))profiles.set(key,{...person,work:[]});
    profiles.get(key).work.push({plan,role:person.role});
  }
  node(parent,"p","People and agents listed in your plans. Manage sign-in access in Settings.");
  if(!profiles.size)return node(parent,"p","No team profiles yet.");
  for(const [type,label] of [["human","Humans"],["agent","Agents"]]){
    const group=[...profiles.values()].filter(p=>p.type===type).sort((a,b)=>a.name.localeCompare(b.name));
    if(!group.length)continue;
    node(parent,"h2",label+" · "+group.length,"groupTitle");
    listHead(parent,"teamGrid",["Name","Role","Plan"]);
    for(const person of group){
      const row=node(parent,"div",undefined,"profile teamGrid");
      node(row,"strong",person.name);
      for(const {plan,role} of person.work){
        const item=node(row,"div");
        detail(item,"Role",role||"Team member");
        link(item,planLabel(plan),planHref(plan)+"#team");
      }
    }
  }
}
function workspaceAccess(parent,plans,creator){
  node(parent,"p","Signed in through Cloudflare Access. Each plan has its own permissions.");
  node(parent,"h2","Plan access","groupTitle");
  if(!plans.length)node(parent,"p","No active memberships.");
  const canManage=creator&&plans.some(p=>p.role==="owner");
  const layout=canManage?"accessGrid canManage":"accessGrid";
  if(plans.length)listHead(parent,layout,canManage?["Plan","Access","Actions"]:["Plan","Access"]);
  for(const p of plans){
    const row=node(parent,"div",undefined,"accessRow "+layout);
    link(row,planLabel(p),planHref(p));
    node(row,"span",labels[p.role]+(p.original?" · Private pilot":""));
    if(creator&&p.role==="owner"){
      const controls=node(row,"div",undefined,"accessLinks");
      link(controls,"Branding",planHref(p)+"#branding");
      if(!p.original)link(controls,"Invite team",home+"/members/"+p.slug);
      else node(controls,"span","Owner only");
    }
  }
  const footer=node(parent,"section",undefined,"actions");
  link(footer,"Explore examples",PUBLIC_GALLERY+"/");
  if(creator)link(footer,"Import plan",home+"/import");
}

function dashboard(data){
  const {email,creator}=data;
  let snapshot,plans,clients;
  function apply(current){
    snapshot=JSON.stringify(current);
    clients=current.clients;
    const names=new Map(clients?.map(c=>[c.id,c.name]));
    plans=current.plans.map(p=>({...p,clientName:names.get(p.clientId)}));
  }
  apply(data);
  document.body.classList.add("dashboard");
  const tabs={overview:"Overview",...(clients?{clients:"Clients"}:{}),projects:"Projects",campaigns:"Campaigns",roles:"Roles",team:"Team",settings:"Settings"};
  const nav=document.createElement("nav");
  nav.setAttribute("aria-label","Workspace");
  root.before(nav);
  const entries=new Map();
  for(const [key,title] of Object.entries(tabs)){
    const a=link(nav,title,"#"+key);
    const group=plans.filter(p=>planKinds[p.type]===title);
    if(Object.values(planKinds).includes(title))node(a,"span",group.length).setAttribute("aria-hidden","true");
    entries.set(key,a);
    if(key==="overview"&&creator&&plans.filter(p=>p.role==="owner").length>1)
      link(nav,"Portfolio","/workspace/portfolio").title="Open portfolio Gantt";
  }
  function revealTab(){
    const current=nav.querySelector("[aria-current]");
    const {left,right}=current.getBoundingClientRect();
    const box=nav.getBoundingClientRect();
    if(left<box.left)nav.scrollLeft+=left-box.left;
    else if(right>box.right)nav.scrollLeft+=right-box.right;
  }
  async function refresh(id,notice,highlight){
    const latest=await request("list");
    if(latest.email!==email||!latest.creator||!latest.clients||
       JSON.stringify(latest.workspaces)!==JSON.stringify(data.workspaces))return location.reload();
    apply(latest);
    const hash=clientHash(id);
    if(location.hash!==hash)history.pushState(null,"",hash);
    draw(highlight);
    message(notice);
  }
  function draw(highlight){
    document.querySelector(".clientDialog[open]")?.close();
    message("");
    const [section,id]=location.hash.slice(1).split("/");
    const tab=entries.has(section)?section:"overview";
    const kind=Object.keys(planKinds).find(key=>planKinds[key]===tabs[tab]);
    for(const entry of entries.values())entry.removeAttribute("aria-current");
    entries.get(tab).setAttribute("aria-current","page");
    revealTab();
    root.replaceChildren();
    root.classList.toggle("category",!!kind);
    document.title=tabs[tab]+" · RUDI Workforce";
    if(tab==="clients")return showClients(plans,clients,id,refresh,highlight);
    const top=node(root,"div",undefined,"pageHeading");
    node(top,"h1",tabs[tab]);
    if(tab==="team")return teamDirectory(root,plans);
    if(tab==="settings")return workspaceAccess(root,plans,creator);
    const selection=kind?plans.filter(p=>p.type===kind):plans;
    if(selection.length)planSummary(kind?top:root,selection,kind);
    planList(root,selection,kind,creator,top);
    if(creator)creationMenu(top,kind);
    if(!kind)upcoming(root,plans);
  }
  draw();
  window.addEventListener("hashchange",()=>draw());
  new ResizeObserver(revealTab).observe(nav);
  // Recheck grants on return without disturbing a search when nothing changed.
  document.addEventListener("visibilitychange",async()=>{
    if(document.hidden)return;
    try{
      const latest=await request("list");
      if(snapshot!==JSON.stringify(latest))location.reload();
    }catch{location.reload()}
  });
  document.addEventListener("click",e=>{
    const menu=root.querySelector(".createMenu[open]");
    if(menu&&!menu.contains(e.target))menu.open=false;
  });
}
