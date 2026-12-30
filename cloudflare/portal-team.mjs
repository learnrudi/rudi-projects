// One profile per visible person, with a separate role, group and link for
// each assignment. The server's grouping keys are scoped to this snapshot.
function preparePortalTeam(plans){
  const profiles=new Map();
  for(const {members} of plans)for(const person of members){
    if(!person.teamProfile)continue;
    const key=person.teamProfile;
    if(!profiles.has(key))profiles.set(key,{name:person.directoryName||person.name,assignments:[]});
    const profile=profiles.get(key);
    profile.assignments.push(portalAssignmentData(person));
    person.directoryName=profile.name;
    person.displayGroup=profile;
  }
  for(const profile of profiles.values()){
    const active=new Set(profile.assignments.map(a=>a.slug));
    profile.destinations=plans.filter(p=>!active.has(p.slug)&&p.role==="owner");
  }
}

function portalAccess(person){
  if(person.type!=="human")return "No sign-in";
  if(person.access==="owner")return "Owner · Full access";
  if(!["viewer","manager","contributor"].includes(person.access))return "No linked sign-in";
  if(!person.visibleTabs.length)return "No access · All tabs hidden";
  const titles={overview:"Overview",team:"Team",gantt:"Gantt",tasks:"Tasks",library:"Library",board:"Board",calendar:"Calendar"};
  return labels[person.access]+" · "+person.visibleTabs.map(tab=>titles[tab]).join(", ");
}

function portalAssignmentData(person){
  const {slug,initiative,name,role,teamGroup:group}=person;
  return {slug,initiative,name,role,group,href:profileHref(person),access:person.access?portalAccess(person):undefined};
}

function portalAssignment(parent,item,owner,profileName){
  const box=node(parent,"div",undefined,"portalAssignment");
  link(box,item.initiative,item.href);
  if(profileName){
    if(item.name!==profileName)node(box,"span",item.name,"assignmentAlias");
    node(box,"span",item.role||"No role listed","assignmentRole");
    node(box,"span",item.group?"Group · "+item.group:"No group listed","assignmentGroup");
  }
  if(owner)node(box,"span",item.access||"No sign-in","assignmentAccess");
}

function renderPortalPerson(group,owner){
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
  const editable=owner&&first.person.personId;
  main.title=multiple||editable?"View assignments for "+first.name:"Open "+first.name+" in "+first.initiative;
  if(!multiple){
    main.onclick=null;
    main.removeAttribute("aria-haspopup");
    portalAssignment(cell,portalAssignmentData(first.person),owner);
    if(!editable)return;
  }
  function showAssignments(){
    const panel=panelFor(first.name+" · Assignments");
    panel.classList.add("portalAssignments");
    const visible=new Set(group.map(row=>row.person.slug));
    const assignments=first.person.displayGroup?.assignments??group.map(row=>portalAssignmentData(row.person));
    for(const item of assignments)if(editable||visible.has(item.slug))portalAssignment(panel,item,owner,first.name);
    if(editable)personActions(panel,first.person);
  }
  main.setAttribute("aria-haspopup","dialog");
  main.onclick=event=>{
    event.preventDefault();
    showAssignments();
  };
  if(!multiple)return;
  const label=countLabel(group.length,"initiative");
  const count=node(cell,"button",label,"teamCount");
  count.type="button";
  count.onclick=showAssignments;
  count.setAttribute("aria-label",label+" for "+first.name);
  count.setAttribute("aria-haspopup","dialog");
}

// Rebuild the first visible row from its own filtered assignments after each
// sort or filter. Every link keeps the original initiative and revision.
function groupPortalRows(rows,owner){
  const groups=new Map();
  for(const row of rows){
    if(row.tr.hidden)continue;
    const key=row.person.displayGroup||row.person.identity||row;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  let extra=0;
  for(const group of groups.values()){
    renderPortalPerson(group,owner);
    extra+=group.length-1;
  }
  return extra;
}

const portalTeam={
  prepare(plans){
    preparePortalTeam(plans);
    if(plans.some(p=>p.members.some(m=>m.personId)))
      this.countNote="Each profile lists its assignments. Each initiative keeps its own permissions.";
  },
  groupRows:rows=>groupPortalRows(rows,true),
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

const viewerTeam={
  prepare:preparePortalTeam,
  groupRows:rows=>groupPortalRows(rows,false),
  countNote:"Each person is counted once across the teams you can see.",
  decorate(parent){
    const table=parent.querySelector(".directoryTable");
    table.classList.add("viewerTeam");
    table.setAttribute("aria-label","Team members and initiatives");
  }
};
