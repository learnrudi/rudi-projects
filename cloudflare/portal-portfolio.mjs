// Consume only the current dashboard's permitted rows. A Tasks selection
// includes due dates for Overview, but never contributes to the timeline.
function portalPortfolio(parent,plans,page,id,ownerChart){
  const schedules=plans.filter(p=>p.scheduleTab==="gantt");
  const libraries=plans.filter(p=>Array.isArray(p.library));
  const gantt=!ownerChart&&schedules.length>0;
  if(!gantt&&!libraries.length&&!ownerChart)return false;
  const nav=node(parent,"nav",undefined,"combinedViews");
  nav.setAttribute("aria-label","Portfolio views");
  const active=page==="portfolio"&&(id==="gantt"&&gantt||id==="library"&&(ownerChart||libraries.length))?id:"";
  function view(name,key){
    const a=link(nav,name,"#portfolio"+(key?"/"+key:""));
    if(active===key)a.setAttribute("aria-current","page");
  }
  view("Initiatives","");
  if(ownerChart)link(nav,"Gantt",ownerChart).setAttribute("aria-label","Portfolio Gantt");
  else if(gantt)view("Gantt","gantt");
  if(ownerChart||libraries.length)view("Library","library");
  if(!active)return false;
  if(active==="gantt")reviewedTimeline(parent,schedules);
  else combinedLibrary(node(parent,"div",undefined,"combinedLibrary"),ownerChart?plans:libraries,!!ownerChart);
  return true;
}

async function combinedLibrary(parent,plans,owner){
  let catalog;
  if(owner){
    parent.textContent="Loading Library…";
    try{
      const response=await fetch("/projects/workspace/library",{mode:"same-origin",cache:"no-store",redirect:"error"});
      if(!response.ok)throw Error();
      catalog=await response.json();
      if(!plans.every(p=>catalog.some(row=>row.slug===p.slug)))throw Error();
      parent.replaceChildren();
    }catch{
      parent.textContent="Library unavailable. Refresh to check your access.";
      return;
    }
  }
  for(const p of plans){
    const box=surface(parent,p.name,planHref(p)+"#library","Open Library →");
    const items=owner?catalog.find(row=>row.slug===p.slug).titles.map(title=>({title})):p.library;
    if(!items.length)node(box,"p",owner?"No documents yet.":"No documents shared yet.");
    for(const {title,url} of items){
      const line=url?link(box,"",url,"workLine"):node(box,"div",undefined,"workLine");
      node(line,"span",title);
      if(url){
        line.target="_blank";
        line.rel="noopener";
        node(line,"span","PDF ↗");
      }
    }
  }
}

function reviewedTimeline(parent,plans){
  const tasks=plans.flatMap(p=>p.tasks);
  if(!tasks.length){node(parent,"p","No shared work is scheduled yet.");return}
  const start=Math.min(...tasks.map(t=>Date.parse(t.start)));
  const end=Math.max(...tasks.map(t=>Date.parse(t.end)));
  const day=86400000;
  const span=end-start+day;
  const width=ms=>100*ms/span+"%";
  const frame=node(parent,"div",undefined,"combinedTimeline");
  const header=node(frame,"div",undefined,"timelineRow timelineHeader");
  node(header,"strong","Shared schedule");
  const axis=node(header,"div");
  const label=value=>dayLabel(new Date(value).toISOString().slice(0,10));
  node(axis,"span",label(start));
  if(span>day*14)node(axis,"span",label(start+Math.floor(span/day/2)*day));
  if(end>start)node(axis,"span",label(end));
  for(const p of plans){
    const group=node(frame,"section");
    link(group,p.name,planHref(p)+"#gantt","timelineProject");
    if(!p.tasks.length)node(group,"p","No shared work scheduled.");
    for(const task of p.tasks){
      const row=node(group,"div",undefined,"timelineRow");
      const caption=node(row,"div");
      node(caption,"strong",task.name);
      const dates=dayLabel(task.start)+(task.start===task.end?"":" – "+dayLabel(task.end));
      node(caption,"span",dates+" · "+task.status);
      const track=node(row,"div",undefined,"timelineTrack");
      track.setAttribute("aria-hidden","true");
      const bar=node(track,"div");
      bar.style.left=width(Date.parse(task.start)-start);
      bar.style.width=width(Date.parse(task.end)-Date.parse(task.start)+day);
      bar.title=dates;
      bar.dataset.status=task.status;
    }
  }
}
