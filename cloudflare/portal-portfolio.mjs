// Only include views supported by the current dashboard's tab grants.
// Filtering below can narrow that set, but never adds a grant.
function portfolioViews(top,plans,requested,{chart,loadLibrary,shared=false,ownerLibraries=false}={}){
  const sources={
    list:plans,
    gantt:plans.filter(p=>p.scheduleTab==="gantt"||p.demoGantt),
    library:plans.filter(p=>ownerLibraries||p.libraryVisible||Array.isArray(p.library))
  };
  const modes=Object.keys(sources).filter(key=>sources[key].length);
  if(modes.length<2)return;
  const pick=node(top,"select",undefined,"portfolioMode");
  pick.setAttribute("aria-label","Portfolio view");
  for(const key of modes)pick.add(new Option(key[0].toUpperCase()+key.slice(1),key));
  if(modes.includes(requested))pick.value=requested;
  let pending;
  function catalog(){
    // Reuse only an in-flight request. Recheck grants when returning to Library.
    pending??=loadLibrary().finally(()=>{pending=null});
    return pending;
  }
  function render(parent,selection,filtered){
    if(pick.value==="gantt"){
      if(chart&&!filtered)link(parent,"Open full portfolio Gantt →",chart,"fullChart");
      reviewedTimeline(parent,selection,shared);
    }else if(pick.value==="library"){
      combinedLibrary(node(parent,"div",undefined,"combinedLibrary"),selection,loadLibrary&&catalog,shared);
    }
  }
  return {pick,source:()=>sources[pick.value],render};
}

async function combinedLibrary(parent,plans,load,shared){
  let catalog;
  if(load){
    parent.textContent="Loading Library…";
    try{
      const rows=await load();
      if(!parent.isConnected)return;
      catalog=new Map(rows.map(row=>[row.slug,row.titles]));
      if(!plans.every(p=>Array.isArray(catalog.get(p.slug))))throw Error();
      parent.replaceChildren();
    }catch{
      if(!parent.isConnected)return;
      parent.textContent="Library unavailable. ";
      button(parent,"Try again",()=>combinedLibrary(parent,plans,load,shared));
      return;
    }
  }
  const groups=plans.map(plan=>({
    plan,items:catalog?catalog.get(plan.slug).map(title=>({title})):plan.library
  }));
  libraryDirectory(parent,groups,shared);
}

function libraryDirectory(parent,groups,shared){
  const bar=node(parent,"div",undefined,"documentTools");
  const search=node(bar,"input");
  search.type="search";
  search.placeholder="Find a document";
  search.setAttribute("aria-label","Search document titles");
  const order=node(bar,"select");
  order.setAttribute("aria-label","Organize documents");
  order.add(new Option("By initiative","initiative"));
  order.add(new Option("Title A–Z","title"));
  const total=node(bar,"span");
  total.setAttribute("role","status");
  const results=node(parent,"div");
  const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
  const byTitle=(a,b)=>collator.compare(a.title,b.title);
  function display(){
    const query=search.value.trim().toLowerCase();
    const grouped=order.value==="initiative";
    const matches=groups.map(({plan,items})=>({plan,items:items
      .filter(item=>item.title.toLowerCase().includes(query))
      .map(item=>({...item,plan})).sort(byTitle)}));
    const found=matches.flatMap(group=>group.items);
    total.textContent=countLabel(found.length,"document");
    results.replaceChildren();
    if(!found.length&&query){
      node(results,"p","No matching documents.");
      button(results,"Clear document search",()=>{search.value="";display();search.focus()});
    }else if(grouped){
      for(const {plan,items} of matches){
        if(query&&!items.length)continue;
        const box=surface(results,plan.name,planHref(plan)+"#library","Open Library →");
        const title=box.querySelector("h2");
        const count=node(title.parentNode,"span",countLabel(items.length,"document"),"documentCount");
        title.after(count);
        if(!items.length)node(box,"p",shared?"No documents shared yet.":"No documents yet.");
        const lines=items.map(item=>documentLine(box,item,false));
        if(!query&&lines.length>5)documentPreview(box,lines);
      }
    }else{
      if(!found.length)node(results,"p",shared?"No documents shared yet.":"No documents yet.");
      for(const item of found.sort(byTitle))documentLine(results,item,true);
    }
  }
  search.oninput=order.onchange=display;
  display();
}

// Give other initiatives space even when the first Library is large.
// Search and the ungrouped index always include every authorized match.
function documentPreview(box,lines){
  const more=node(box,"button",undefined,"moreDocuments");
  more.type="button";
  function expand(open){
    for(const line of lines.slice(5))line.hidden=!open;
    more.textContent=open?"Show fewer":"Show all "+countLabel(lines.length,"document");
    more.setAttribute("aria-expanded",String(open));
  }
  more.onclick=()=>expand(more.getAttribute("aria-expanded")!=="true");
  expand(false);
}

function documentLine(parent,{plan,title,url},showSource){
  const line=url?link(parent,"",url,"workLine"):node(parent,"div",undefined,"workLine");
  const name=node(line,"span");
  node(name,"strong",title);
  if(showSource){
    if(url)node(name,"small",plan.name);
    else link(name,plan.name+" →",planHref(plan)+"#library");
  }
  if(url){
    line.target="_blank";
    line.rel="noopener";
    node(line,"span","PDF ↗");
  }
  return line;
}

function reviewedTimeline(parent,plans,shared){
  const tasks=plans.flatMap(p=>p.tasks);
  if(!tasks.length){node(parent,"p",shared?"No shared work is scheduled yet.":"No work is scheduled yet.");return}
  const start=Math.min(...tasks.map(t=>Date.parse(t.start)));
  const end=Math.max(...tasks.map(t=>Date.parse(t.end)));
  const day=86400000;
  const span=end-start+day;
  const width=ms=>100*ms/span+"%";
  const frame=node(parent,"div",undefined,"combinedTimeline");
  const header=node(frame,"div",undefined,"timelineRow timelineHeader");
  node(header,"strong",shared?"Shared schedule":"Schedule");
  const axis=node(header,"div");
  const label=value=>dayLabel(new Date(value).toISOString().slice(0,10));
  node(axis,"span",label(start));
  if(span>day*14)node(axis,"span",label(start+Math.floor(span/day/2)*day));
  if(end>start)node(axis,"span",label(end));
  for(const p of plans){
    const group=node(frame,"section");
    link(group,p.name,planHref(p)+"#gantt","timelineProject");
    if(!p.tasks.length)node(group,"p",shared?"No shared work scheduled.":"No work scheduled.");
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
