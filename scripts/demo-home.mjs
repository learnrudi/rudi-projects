// These views are shortcuts into the actual editors. Keep the existing sample URLs
// and storage keys, including "role" for ongoing operations.
const demoViews={
  project:[["team","Team"],["gantt","Gantt"],["library","Library"]],
  campaign:[["prospects","Prospects"],["sequences","Sequences"],["pipeline","Pipeline"]],
  role:[["tasks","Tasks"],["deliverables","Deliverables"],["analytics","Analytics"]]
};

function demoAttention(container,source,path){
  const active=source.tasks.filter(task=>task.status!=="Done");
  const next=active.find(task=>task.status==="Blocked")??
    active.find(task=>task.status==="In progress")??active.find(task=>task.kind==="decision");
  if(!next)return;
  const jump=add(container,"a","demoTask");
  jump.href=path+"#task-"+encodeURIComponent(next.id);
  const state=add(jump,"span","demoStatus",next.status);
  state.classList.toggle("blocked",next.status==="Blocked");
  const names=add(jump,"span","demoTaskName");
  add(names,"strong","",next.name);
  add(names,"small","",source.name);
  add(jump,"span","demoAssignee",next.assignee||"Unassigned");
  add(jump,"span","demoArrow","→").setAttribute("aria-hidden","true");
}

function populateDemoHome(samples){
  const queue=get("demoQueue");
  queue.replaceChildren();
  for(const sample of samples){
    const slug=sample.type;
    const path="/?example="+slug;
    const source=demoSource(sample,path);
    const card=gallery.querySelector('.exampleGrid a[href="?example='+slug+'"]');
    card.querySelector("strong").textContent=source.name;
    const links=card.nextElementSibling;
    links.replaceChildren();
    for(const [view,label] of demoViews[slug]){
      add(links,"a","",label).href=path+"#"+view;
    }
    demoAttention(queue,source,path);
  }
  get("demoAttention").hidden=!queue.children.length;
}

if(personalEditor){
  if(storeForPage)personalProjectHeader();
}else if(gallery){
  const samples=JSON.parse(get("exampleData").textContent);
  const nav=get("exampleNav");
  const example=nav.parentElement===document.body;
  if(example)nav.remove();
  const path=location.pathname+location.search;
  if(draftPath.test(path)){
    try{sessionStorage.setItem(draftListKey,JSON.stringify([...new Set([path,...sessionDrafts()])]))}
    catch{ /* Browser storage can be disabled. */ }
  }
  function setupEditor(){
    if(pristinePlan())return;
    mountProjectPicker(demoProjects(samples),demoLinks);
    demoTabMenu();
    const profile=example&&/^#team\/(\d+)\/sample$/.exec(location.hash);
    if(profile){
      const member=plan.team[Number(profile[1])];
      const original=samples.find(p=>p.type===plan.type).team[Number(profile[1])];
      selectSection("team");
      if(original&&member?.name===original.name)openTeamMember(member.name);
      else notice("The team has changed. Choose a profile from the current list.");
    }
  }
  if(example||!pristinePlan())setupEditor();
  else{
    populateDemoHome(samples);
    window.addEventListener("pageshow",event=>{if(event.persisted)populateDemoHome(samples)});
    const created=new MutationObserver(()=>{
      if(!pristinePlan()){
        created.disconnect();
        setupEditor();
        demoPortfolioLink();
      }
    });
    created.observe(get("workspaceTabs"),{attributes:true,attributeFilter:["hidden"]});
  }
  demoHeader();
}
