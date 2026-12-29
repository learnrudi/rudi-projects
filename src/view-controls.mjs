// Shared by the portable editor, reviewed views and the connected Cloud page.
// Callers supply only the actions that their host and the current grant allow.
function viewHeading(root,title){
  const heading=add(root,"div","viewHeading");
  add(heading,"h2",root.id==="overview"?"":"tabTitle",title);
  return add(heading,"div","viewActions");
}

// Expandable summaries and whole-row buttons keep their native keyboard behavior.
// Use the same grid for the visible labels and the values beneath them.
function columnHead(parent,layout,labels){
  const head=add(parent,"div","columnHead "+layout);
  for(const [cls,label] of labels)add(head,"span",cls,label);
  return head;
}
function labeledValue(parent,tag,cls,label,value){
  const cell=add(parent,tag,cls);
  add(cell,"span","fieldLabel",label+" · ");
  add(cell,"span","fieldValue",value);
  return cell;
}

// The editor supplies inputs. The portfolio supplies non-interactive values
// and never loads the editor or its write handlers.
function drawerField(area,label,wide,readOnly=false){
  const wrap=add(area,readOnly?"div":"label","editField"+(wide?" wide":""));
  add(wrap,readOnly?"dt":"span","",label);
  return wrap;
}
function taskIdentityFields(field,t){
  const title=field("Work item name","text",t.name,{max:120,wide:true,required:true});
  const kind=field("Type","select",t.kind,{choices:kinds});
  return {title,kind};
}
function taskDateFields(field,t){
  const start=field("Start date","date",t.start,{required:true});
  const end=field("Finish date","date",t.end,{required:true});
  return {start,end};
}
function drawerActions(area,label,dialog=panel){
  const actions=add(area,"div","editActions");
  action(actions,label,()=>{if(!area.hasAttribute("aria-busy"))dialog.close()},"cancel");
  return actions;
}

function controlIcon(control,icon){
  const paths={
    workspace:"M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z",
    settings:"M4 4h16v16H4zM4 10h16M10 10v10",
    copy:"M9 8h11v13H9zM15 5V3H4v13h2",
    export:"M8 5H6v5l-2 2 2 2v5h2M16 5h2v5l2 2-2 2v5h-2M13 9l-2 6",
    print:"M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1",
    reset:"M4 10a8 8 0 1 1 1 7M4 4v6h6",
    grid:"M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
    list:"M3 5h18M3 12h18M3 19h18",
    more:"M12 5v.1M12 12v.1M12 19v.1",
    sheet:"M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4",
    paperclip:"M21 11.5 12 20.5a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8L15 6.3",
    filters:"M3 5h18M6 12h12M10 19h4",
    plus:"M5 12h14M12 5v14",
    folder:"M3 6a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z M9 13h6m-3-3v6",
    link:"m9 15 6-6m-5-1 3.2-3.2a4.25 4.25 0 1 1 6 6L16 14m-2 2-3.2 3.2a4.25 4.25 0 1 1-6-6L8 10",
    share:"M4 11v9h16v-9M12 15V3m-5 5 5-5 5 5",
    upload:"M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5",
    edit:"m4 16 12-12a2.83 2.83 0 0 1 4 4L8 20l-5 1ZM14 6l4 4",
    manager:"M4 5h16v14H4zM7 10l1.5 1.5L11 9m2 1h4M7 15h10",
    tabs:"M3 5h18v14H3zM9 5v14M15 5v14"
  };
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("aria-hidden","true");
  svg.setAttribute("viewBox","0 0 24 24");
  const path=document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",paths[icon]);
  svg.append(path);
  control.prepend(svg);
}

function viewAction(controls,label,run,icon="plus",short=label){
  const control=button(controls,"viewAction",label,run);
  control.title=label;
  control.setAttribute("aria-haspopup","dialog");
  controlIcon(control,icon);
  add(control,"span","",short);
  return control;
}

function tabEdges(strip){
  strip.classList.toggle("earlierTabs",strip.scrollLeft>1);
  strip.classList.toggle("laterTabs",strip.scrollWidth-strip.clientWidth-strip.scrollLeft>1);
}

// Reveal only the clipped side, without scrolling the page or other panes.
function revealSelectedTab(){
  const strip=get("workspaceTabs");
  // Cloud removes the entire workspace on access changes.
  if(!strip)return;
  tabEdges(strip);
  if(strip.scrollWidth<=strip.clientWidth)return;
  const selected=strip.querySelector('button[aria-pressed="true"]:not([hidden])');
  if(!selected)return;
  const {left,right}=strip.getBoundingClientRect();
  const tab=selected.getBoundingClientRect();
  if(tab.left<left)strip.scrollLeft+=tab.left-left-20;
  else if(tab.right>right)strip.scrollLeft+=tab.right-right+20;
}

// The host supplies counts for the loaded tasks only. The legend is the text alternative.
function statusChart(root,counts){
  const taskTones={Done:"var(--deep-teal)","In progress":"#4779bb",Blocked:"#ca5639",Planned:"#d7d3cb"};
  const card=add(root,"section","reportCard");
  add(card,"h3","","Task status");
  const chart=add(card,"div","statusChart");
  const total=tasks.length;
  const pie=add(chart,"div","taskPie");
  pie.setAttribute("aria-hidden","true");
  const legend=add(chart,"div","chartKey");
  let angle=0;
  const stops=[];
  for(const [label,color] of Object.entries(taskTones)){
    const value=counts[label];
    if(value){
      const end=angle+360*value/total;
      stops.push(color+" "+angle+"deg "+end+"deg");
      angle=end;
    }
    const line=add(legend,"div","keyLine");
    add(line,"i").style.background=color;
    add(line,"span","",label);
    add(line,"b","",value);
  }
  if(total)pie.style.background="conic-gradient("+stops.join(",")+")";
  const center=add(pie,"div");
  const percent=total?Math.round(100*counts.Done/total)+"%":"—";
  add(center,"b","",percent);
  add(center,"small","","complete");
  add(card,"span","reportFoot",total?counts.Done+" of "+total+" tasks complete":"No scheduled tasks");
}
