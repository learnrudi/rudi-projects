// Bundled with the private workspace page. Links always use the server's partition.
const planKinds={project:"Projects",campaign:"Campaigns",role:"Operations"};
const planHref=p=>p.path??(p.original?(["workspace.learnrudi.com","rudi.learnrudi.com"].includes(location.hostname)?"https://rudi-projects.learnrudi.com":"")+"/projects/"+p.slug:destination(p.slug));
const dayLabel=value=>value?new Date(value+"T12:00").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"Ongoing";
const updatedLabel=value=>value?new Date(value).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"—";
const countLabel=(count,label)=>count+" "+label+(count===1?"":"s");

function newPlanLink(el,kind){
  const draftUrl=()=>PUBLIC_GALLERY+"/?draft="+crypto.randomUUID()+"&new="+kind;
  const a=link(el,"New "+(kind==="role"?"operation":kind),draftUrl());
  a.title="Start a browser draft and choose Save online to add it here";
  a.onclick=()=>{a.href=draftUrl()};
  return a;
}
function creationMenu(parent,kind){
  const actions=node(parent,"div",undefined,"createActions");
  link(actions,"Import plan",home+"/import");
  if(kind)newPlanLink(actions,kind).className="quickCreate";
  const menu=node(actions,"details",undefined,"createMenu");
  node(menu,"summary","+ New");
  const options=node(menu,"div");
  for(const type of kind?[kind]:Object.keys(planKinds))newPlanLink(options,type);
  link(options,"Import plan",home+"/import","menuImport");
  menu.onkeydown=e=>{
    if(e.key==="Escape"){menu.open=false;menu.querySelector("summary").focus()}
  };
  menu.onfocusout=e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget))menu.open=false};
}
function planSummary(parent,plans){
  const stats=node(parent,"div",undefined,"summaryLine");
  const sum=key=>plans.reduce((n,p)=>n+p[key],0);
  const done=sum("done"),total=sum("total"),blocked=sum("blocked");
  node(stats,"span",countLabel(plans.length,"initiative"));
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
const openPlanHref=p=>planHref(p)+(p.first?"":p.scheduleTab?"#"+p.scheduleTab:"");
function initiative(p){
  const href=planHref(p);
  const shared={href,initiative:p.name,slug:p.slug};
  const members=p.team.map((m,index)=>({...m,...shared,index,planRevision:p.planRevision,
    identity:m.identity??m.profileId,
    supervised:!!p.me&&m.supervisor===p.me}));
  const tasks=p.tasks.map(t=>({...t,...shared}));
  return {...p,members,tasks};
}

function panelFor(title){
  const dialog=node(document.body,"dialog",undefined,"workspacePanel");
  dialog.setAttribute("aria-label",title);
  const heading=node(dialog,"div",undefined,"blockTop");
  node(heading,"h2",title);
  button(heading,"Close",()=>dialog.close());
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  return dialog;
}
function workList(title,list){
  const dialog=panelFor(title);
  for(const t of list)workLine(dialog,t,fmtDate(t.end),t.status==="Blocked"?"block":"clock");
  if(!list.length)node(dialog,"p","No work to show.");
}
function initiativeList(items){
  const dialog=panelFor("My initiatives");
  for(const p of items)link(dialog,p.name,openPlanHref(p),"workLine");
}
function peopleList(items){
  const dialog=panelFor("AI teammates I supervise");
  if(!items.length)node(dialog,"p","No supervised AI teammates.");
  for(const m of items)link(dialog,m.name+" · "+m.initiative,profileHref(m),"workLine");
}

// Group after filtering. Every assignment retains its own profile link and role.
function linkedPeople(rows){
  const groups=new Map();
  for(const row of rows){
    const {person}=row;
    if(row.tr.hidden||!person.identity)continue;
    if(!groups.has(person.identity))groups.set(person.identity,[]);
    groups.get(person.identity).push(row);
  }
  let extra=0;
  for(const group of groups.values()){
    const first=group[0],cell=first.tr.querySelector(".personPlan");
    cell.replaceChildren();
    for(const row of group){
      const a=link(cell,row.initiative,profileHref(row.person));
      a.title=row.name+" · "+row.role;
      if(row!==first){row.tr.hidden=true;extra++}
    }
    const roles=first.tr.querySelector(".memberRole");
    roles.textContent=[...new Set(group.map(row=>row.role))].join(" · ");
    const teams=first.tr.querySelector(".memberGroup");
    if(teams)teams.textContent=[...new Set(group.map(row=>row.group).filter(Boolean))].join(" · ");
    const supervisor=first.tr.querySelector(".supervisor");
    if(supervisor)supervisor.textContent=[...new Set(group.map(row=>row.supervisor).filter(Boolean))].join(" · ");
    const main=first.tr.querySelector(".openPerson");
    main.onclick=group.length<2?null:event=>{
      event.preventDefault();
      const dialog=panelFor((first.person.directoryName||first.name)+" · Assignments");
      for(const row of group)link(dialog,row.initiative+" · "+row.role,profileHref(row.person),"workLine");
    };
  }
  return extra;
}
function humanCount(humans){
  const identities=new Map();
  for(const m of humans)if(m.profileId&&typeof m.identity==="number")identities.set(m.profileId,m.identity);
  return new Set(humans.map(m=>m.displayGroup??identities.get(m.profileId)??m.identity??m.profileId??m)).size;
}
function teamDirectory(parent,plans,filter,value,layout){
  const people=plans.flatMap(p=>p.members);
  if(filter==="type"&&["Human","Agent"].includes(value)&&!people.some(p=>p.type===value.toLowerCase())){
    node(parent,"p",value==="Human"?"No people assigned.":"No AI teammates assigned.");
    link(parent,"Show all team members","#team");
    return;
  }
  const groupRows=layout?.groupRows??(people.some(p=>p.identity)?linkedPeople:null);
  teamTable(parent,people,{directory:true,groupRows,profile(cell,person){
    const a=link(cell,person.directoryName||person.name,profileHref(person),"openPerson");
    if(person.profileId){
      const add=node(cell,"button","Add to initiative");
      add.type="button";
      add.dataset.addProfile=person.profileId;
      add.setAttribute("aria-label","Add "+person.directoryName+" to initiative");
    }
    a.title="Open "+person.name+" in "+person.initiative;
  }});
  layout?.decorate(parent);
  if(!["group","type"].includes(filter))return;
  const pick=parent.querySelector('[aria-label="Filter by team '+filter+'"]');
  if(!pick)return;
  let target;
  try{target=decodeURIComponent(value)}catch{return}
  // The first option clears the filter. A later empty value selects members without a group.
  const option=Array.from(pick.options).find(o=>o.index>0&&o.value===target);
  if(!option)return;
  pick.selectedIndex=option.index;
  pick.dispatchEvent(new Event("change"));
}

function planAccessLinks(row,p,creator){
  if(p.role==="manager"){
    link(node(row,"div",undefined,"accessLinks"),p.preview?"Preview access":"Manage",planHref(p)+(p.preview?"":"#settings"));
    return;
  }
  if(!creator||p.role!=="owner")return;
  const controls=node(row,"div",undefined,"accessLinks");
  link(controls,"Branding",planHref(p)+"#branding");
  if(!p.original){
    link(controls,"Invite team",home+"/members/"+p.slug);
    link(controls,"Permissions",planHref(p)+"#permissions");
  }else node(controls,"span","Owner only");
}

function workspaceAccess(parent,plans,creator,examples){
  node(parent,"p","Signed in through Cloudflare Access. Each initiative has its own permissions.");
  node(parent,"h2","Initiative access","groupTitle");
  if(!plans.length)node(parent,"p","No active memberships.");
  const canManage=plans.some(p=>p.role==="manager"||creator&&p.role==="owner");
  const layout=canManage?"accessGrid canManage":"accessGrid";
  if(plans.length)listHead(parent,layout,canManage?["Initiative","Access","Actions"]:["Initiative","Access"]);
  for(const p of plans){
    const row=node(parent,"div",undefined,"accessRow "+layout);
    link(row,planLabel(p),planHref(p));
    node(row,"span",labels[p.role]+(p.original?" · Private pilot":""));
    planAccessLinks(row,p,creator);
  }
  if(!examples)return;
  const footer=node(parent,"section",undefined,"actions");
  link(footer,"Explore examples",PUBLIC_GALLERY+"/");
  if(creator)link(footer,"Import plan",home+"/import");
}

function dashboard(data,{examples=true,local,progress,portal=false,teamLayout,portfolioView}={}){
  const {email,creator,manageSlug}=data;
  const canManagePeople=examples?creator:!!manageSlug;
  const hosted=examples&&!local;
  let snapshot,plans,clients,units,canCombine,teamSettings;
  function apply(current){
    snapshot=JSON.stringify(current);
    clients=current.clients;
    units=current.units;
    canCombine=current.portfolio;
    plans=current.plans.map(initiative);
    teamLayout?.prepare(plans);
    teamSettings=hosted&&current.directory?teamCatalog(current.teamChoices):null;
  }
  apply(data);
  document.body.classList.add("dashboard");
  if(hosted)document.body.classList.add("workspaceHome");
  const tabs={overview:"Overview",portfolio:"Portfolio",team:"Team",settings:"Settings"};
  // A portal receives only active memberships. Keep the main workspace creation
  // and archive routes independent of the reviewed portal's project count.
  const single=portal&&plans.length<2;
  if(single)delete tabs.portfolio;
  const nav=document.createElement("nav");
  nav.setAttribute("aria-label","Workspace");
  root.before(nav);
  const entries=new Map();
  for(const [key,title] of Object.entries(tabs))entries.set(key,link(nav,title,"#"+key));
  let typeNav;
  function revealTab(nav){
    const current=nav.querySelector("[aria-current]");
    if(!current)return;
    const {left,right}=current.getBoundingClientRect();
    const box=nav.getBoundingClientRect();
    if(left<box.left)nav.scrollLeft+=left-box.left;
    else if(right>box.right)nav.scrollLeft+=right-box.right;
  }
  const tabSizes=new ResizeObserver(changes=>{
    for(const {target} of changes)revealTab(target);
  });
  tabSizes.observe(nav);
  async function refresh(id,notice,highlight){
    const old=location.hash;
    const latest=await request("list",{dashboard:true});
    if(latest.email!==email||latest.creator!==creator||JSON.stringify(latest.workspaces)!==JSON.stringify(data.workspaces))
      return location.reload();
    apply(latest);
    if(id!==undefined&&location.hash===old){
      const hash=clientHash(id);
      if(location.hash!==hash)history.pushState(null,"",hash);
    }
    draw(highlight);
    message(notice);
  }
  async function save(action,fields,notice){
    const receipt=await request(action,fields);
    try{await refresh(undefined,notice)}
    catch{location.reload();return}
    return receipt;
  }
  let stopProgress,viewVersion=0;
  async function reloadSummary(){
    const prior=viewVersion;
    const latest=await request("list",{dashboard:true});
    if(prior!==viewVersion||document.querySelector("dialog[open],details[open]"))return false;
    if(latest.email!==email||latest.creator!==creator){location.reload();return true}
    if(snapshot===JSON.stringify(latest))return false;
    apply(latest);
    draw();
    return true;
  }
  function draw(highlight){
    viewVersion++;
    stopProgress?.();
    stopProgress=undefined;
    for(const dialog of document.querySelectorAll("dialog[open]"))dialog.close();
    message("");
    const [section,id,value]=location.hash.slice(1).split("/");
    const requested=section==="roles"?"operations":section;
    const page=single&&Object.hasOwn(portfolioTabs,requested)?"overview":requested;
    const tab=Object.hasOwn(portfolioTabs,page)?"portfolio":page==="clients"&&clients?"settings":entries.has(page)?page:"overview";
    for(const entry of entries.values())entry.removeAttribute("aria-current");
    entries.get(tab).setAttribute("aria-current","page");
    revealTab(nav);
    const offset=typeNav?.scrollLeft??0;
    if(typeNav)tabSizes.unobserve(typeNav);
    typeNav=null;
    root.replaceChildren();
    const title=tab==="portfolio"&&page!=="portfolio"?portfolioTabs[page]:tabs[tab];
    document.title=title+" · RUDI Workspace";
    if(page==="clients"&&clients){
      // Keep older filing links usable without treating labels as authenticated portals.
      const names=new Map(clients.map(c=>[c.id,c.name]));
      return showClients(plans.map(p=>({...p,clientName:names.get(p.clientId)})),clients,id,refresh,highlight);
    }
    node(root,"h1",title,"tabTitle");
    if(tab==="team"){
      if(teamSettings)return directoryTools(root,plans,units,save,teamSettings,id,value);
      if(canManagePeople)link(root,"People & permissions","#settings","legacyFiling");
      return teamDirectory(root,plans,id,value,teamLayout);
    }
    if(tab==="settings"){
      if(local)return local.settings(root,plans);
      if(hosted)return settingsSections(root,{plans,sample:data.sample,organization:data.organization,units,teamSettings,clients,creator,save,id,value,email});
      if(canManagePeople)peopleSettings(root,plans,manageSlug);
      if(units)businessSettings(root,plans,units,save);
      profileLinks(root,plans,canManagePeople,save);
      if(clients)link(root,"Manage existing client labels","#clients","legacyFiling");
      return workspaceAccess(root,plans,creator,examples);
    }
    if(tab==="portfolio"){
      const options=portfolioView?.(plans,canCombine);
      typeNav=portfolio(plans,page,creator,units,options,save,id,draw,value);
      typeNav.scrollLeft=offset;
      tabSizes.observe(typeNav);
      return;
    }
    const current=plans.filter(p=>p.status!=="Archived");
    overview(current,page==="my-work",creator,local,plans,{directory:!!teamSettings,units,single,countNote:teamLayout?.countNote});
    if(page!=="my-work"&&current.length)stopProgress=progress?.(current,reloadSummary);
  }
  draw();
  window.addEventListener("hashchange",()=>{draw();window.scrollTo(0,0)});
  document.addEventListener("visibilitychange",async()=>{
    if(document.hidden)return;
    try{
      const latest=local?local.read():await request("list",{dashboard:true});
      if(snapshot!==JSON.stringify(latest))location.reload();
    }catch{location.reload()}
  });
  document.addEventListener("click",e=>{
    const menu=root.querySelector(".createMenu[open]");
    if(menu&&!menu.contains(e.target))menu.open=false;
  });
}
