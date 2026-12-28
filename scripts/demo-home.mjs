function demoType(type){return type==="role"?"operation":type}
function demoTitle(type){
  const label=demoType(type);
  return label[0].toUpperCase()+label.slice(1);
}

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

if(gallery){
  const samples=JSON.parse(get("exampleData").textContent);
  if(get("exampleNav").parentElement===document.body){
    mountProjectPicker(demoProjects(samples),demoLinks);
  }else if(pristinePlan()){
    populateDemoHome(samples);
    window.addEventListener("pageshow",event=>{if(event.persisted)populateDemoHome(samples)});
  }
}
