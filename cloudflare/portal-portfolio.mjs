// Each adapter supplies only the current identity's authorized plans. Keep the
// full owner chart available alongside scoped inline timelines for collaborators.
function portfolioViews(parent,plans,page,id,{chart,loadLibrary,shared=false}={}){
  const schedules=plans.filter(p=>p.scheduleTab==="gantt");
  const libraries=plans.filter(p=>p.libraryVisible||Array.isArray(p.library));
  if(!chart&&!schedules.length&&!libraries.length)return false;
  const nav=node(parent,"nav",undefined,"combinedViews");
  nav.setAttribute("aria-label","Portfolio views");
  const active=page==="portfolio"&&(id==="gantt"&&!chart&&schedules.length||id==="library"&&libraries.length)?id:"";
  function view(name,key){
    const a=link(nav,name,"#portfolio"+(key?"/"+key:""));
    if(active===key)a.setAttribute("aria-current","page");
  }
  view("Initiatives","");
  if(chart)link(nav,"Gantt",chart).setAttribute("aria-label","Portfolio Gantt");
  else if(schedules.length)view("Gantt","gantt");
  if(libraries.length)view("Library","library");
  if(!active)return false;
  if(active==="gantt")reviewedTimeline(parent,schedules);
  else combinedLibrary(node(parent,"div",undefined,"combinedLibrary"),libraries,loadLibrary,shared);
  return true;
}

async function combinedLibrary(parent,plans,load,shared){
  let catalog;
  if(load){
    parent.textContent="Loading Library…";
    try{
      const rows=await load();
      catalog=new Map(rows.map(row=>[row.slug,row.titles]));
      if(!plans.every(p=>Array.isArray(catalog.get(p.slug))))throw Error();
      parent.replaceChildren();
    }catch{
      parent.textContent="Library unavailable. Refresh to check your access.";
      return;
    }
  }
  for(const p of plans){
    const box=surface(parent,p.name,planHref(p)+"#library","Open Library →");
    const items=catalog?catalog.get(p.slug).map(title=>({title})):p.library;
    if(!items.length)node(box,"p",shared?"No documents shared yet.":"No documents yet.");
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
