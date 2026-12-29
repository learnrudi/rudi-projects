// Display groups are scoped to one owner's current portal snapshot. They never
// supply an identity for sign-in, profile edits, task attribution or permissions.
function preparePortalTeam(plans){
  const byName=new Map();
  for(const {members} of plans)for(const person of members){
    if(person.type!=="human")continue;
    const name=person.name.normalize("NFC").trim();
    if(!byName.has(name))byName.set(name,[]);
    byName.get(name).push(person);
  }
  for(const entries of byName.values()){
    const links=entries.filter(p=>p.access!=="unlinked");
    // Never combine distinct sign-ins or ambiguous names within one initiative.
    if(new Set(entries.map(p=>p.slug)).size!==entries.length)continue;
    if(new Set(links.map(p=>p.identity||p)).size>1)continue;
    if(links.length===entries.length)continue;
    const key=links[0]?.identity||{};
    for(const person of entries)person.displayGroup=key;
  }
}

function portalAccess(person){
  if(person.type!=="human")return "No sign-in";
  if(person.access==="owner")return "Owner · Full access";
  if(person.access!=="viewer")return "No linked sign-in";
  if(!person.visibleTabs.length)return "No access · All tabs hidden";
  const titles={overview:"Overview",team:"Team",gantt:"Gantt",tasks:"Tasks",library:"Library"};
  return "View only · "+person.visibleTabs.map(tab=>titles[tab]).join(", ");
}

function portalAssignment(parent,row,showRole){
  const box=node(parent,"div",undefined,"portalAssignment");
  link(box,row.initiative,profileHref(row.person));
  if(showRole){
    const details=[row.role,row.group].filter(Boolean).join(" · ");
    if(details)node(box,"span",details,"assignmentRole");
  }
  node(box,"span",portalAccess(row.person),"assignmentAccess");
}

function renderPortalPerson(group){
  const first=group[0],multiple=group.length>1;
  const cell=first.tr.querySelector(".personPlan");
  cell.replaceChildren();
  for(const row of group)if(row!==first)row.tr.hidden=true;
  for(const [selector,key] of [[".memberRole","role"],[".memberGroup","group"]]){
    const field=first.tr.querySelector(selector);
    if(!field)continue;
    const values=new Set(group.map(row=>row[key]));
    field.textContent=values.size===1?first[key]:values.has("")?"Varies":countLabel(values.size,key);
  }
  const main=first.tr.querySelector(".openPerson");
  main.title=multiple?"View assignments for "+first.name:"Open "+first.name+" in "+first.initiative;
  if(!multiple){
    main.onclick=null;
    main.removeAttribute("aria-haspopup");
    portalAssignment(cell,first,false);
    return;
  }
  function showAssignments(){
    const panel=panelFor(first.name+" · Assignments");
    panel.classList.add("portalAssignments");
    for(const row of group)portalAssignment(panel,row,true);
  }
  main.setAttribute("aria-haspopup","dialog");
  main.onclick=event=>{
    event.preventDefault();
    showAssignments();
  };
  const label=countLabel(group.length,"initiative");
  const count=node(cell,"button",label,"teamCount");
  count.type="button";
  count.onclick=showAssignments;
  count.setAttribute("aria-label",label+" for "+first.name);
  count.setAttribute("aria-haspopup","dialog");
}

// Rebuild the first visible row from its own filtered assignments after each
// sort or filter. Every link keeps the original initiative and revision.
function groupPortalRows(rows){
  const groups=new Map();
  for(const row of rows){
    if(row.tr.hidden)continue;
    const key=row.person.displayGroup||row.person.identity||row;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  let extra=0;
  for(const group of groups.values()){
    renderPortalPerson(group);
    extra+=group.length-1;
  }
  return extra;
}

const portalTeam={
  prepare:preparePortalTeam,
  groupRows:groupPortalRows,
  countNote:"Matching names are grouped for display unless their sign-ins differ. Each initiative keeps its own permissions.",
  decorate(parent){
    const table=parent.querySelector(".directoryTable");
    table.classList.add("portalTeam");
    table.setAttribute("aria-label","Team members and initiative access");
    const heading=table.querySelector("th.personPlan button");
    heading.textContent="Initiative and access";
    heading.parentElement.setAttribute("aria-label",heading.textContent);
    node(parent,"p",this.countNote,"countNote");
  }
};
