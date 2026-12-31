const portfolioTabs={portfolio:"All Initiatives",projects:"Projects",campaigns:"Campaigns",operations:"Operations"};
const initiativeStates=["Active","Completed","Paused","Archived"];

function statusControl(parent,plan,creator,save,plans){
  const cell=node(parent,"div",undefined,"planStatus statusLabel "+(plan.status||"unavailable"));
  if(!creator||plan.role!=="owner"||!plan.planRevision||!plan.status){
    node(cell,"span",plan.status||"Status unavailable");
    return;
  }
  const pick=node(cell,"select");
  pick.setAttribute("aria-label","Status for "+plan.name);
  const automatic=plan.type!=="role"&&plan.total&&plan.done===plan.total?"Completed":"Active";
  const manual=plan.status==="Paused"||plan.status==="Archived";
  pick.add(new Option(manual?"Restore · "+automatic:automatic,"Automatic"));
  pick.add(new Option("Paused","Paused"));
  pick.add(new Option(plan.status==="Archived"?"Archived":"Retire initiative…","Archived"));
  const previous=manual?plan.status:"Automatic";
  pick.value=previous;
  pick.title=plan.type==="role"?"An Operation stays active between requests. Pause or archive it here.":"Active and Completed follow task progress. Pause or archive without changing tasks.";
  pick.onchange=async()=>{
    const status=pick.value;
    if(status==="Archived"){
      pick.value=previous;
      pick.focus();
      return retireInitiative(plan,plans,save);
    }
    pick.disabled=true;
    const {slug,planRevision}=plan;
    try{
      await save("setInitiativeStatus",{slug,planRevision,status},plan.name+" · "+(status==="Automatic"?automatic:status));
      const row=Array.from(root.querySelectorAll(".planRow")).find(el=>el.dataset.slug===slug);
      const view=root.querySelector(".viewPicker");
      const fallback=view.getClientRects().length?view:root.querySelector(".statusFilter select");
      (row?.querySelector(".planStatus select")??fallback)?.focus();
    }catch(error){
      pick.value=previous;
      pick.disabled=false;
      message(error.message,true);
      pick.focus();
    }
  };
}

function statusFilter(tools,plans,state){
  if(!plans.some(p=>p.status!==undefined))return;
  const label=node(tools,"label",undefined,"statusFilter");
  node(label,"span","Status");
  const select=node(label,"select");
  select.setAttribute("aria-label","Filter by initiative status");
  for(const value of ["Current",...initiativeStates,"All"])
    select.add(new Option(value==="All"?"All statuses":value,value));
  if(initiativeStates.includes(state)||state==="All")select.value=state;
  const note=node(label,"span","","statusHint");
  note.setAttribute("aria-live","polite");
  return {select,note};
}

function unitSelect(parent,units,id,label,all=false){
  const pick=node(parent,"select",undefined,"unitPick");
  pick.setAttribute("aria-label",label);
  if(all)pick.add(new Option("All business units",""));
  for(const unit of units.items)pick.add(new Option(unit.name,unit.id));
  pick.add(new Option("No business unit","none"));
  pick.value=id||"none";
  if(all&&!id)pick.selectedIndex=0;
  return pick;
}

function assignUnit(row,plan,units,save){
  if(plan.assignment===undefined){
    node(row,"span","—","unitLabel");
    return;
  }
  const label="Business unit for "+plan.name;
  const field=node(row,"label",undefined,"planUnit");
  node(field,"span","Business unit");
  const pick=unitSelect(field,units,plan.unitId,label);
  pick.onchange=async()=>{
    const target=units.items.find(item=>item.id===pick.value);
    pick.disabled=true;
    try{
      await save("assignUnit",{slug:plan.slug,assignment:plan.assignment,version:units.version,
        id:target?.id??null,revision:target?.revision},plan.name+" · "+(target?.name||"No business unit"));
      const next=Array.from(root.querySelectorAll(".planRow")).find(el=>el.dataset.slug===plan.slug);
      const picker=next?.querySelector(".unitPick");
      const focus=picker?.getClientRects().length?picker:next?.querySelector(".planInfo");
      const search=root.querySelector(".planSearch");
      (focus||(search.getClientRects().length?search:root.querySelector(".viewPicker")))?.focus();
    }catch(error){
      pick.disabled=false;
      pick.value=plan.unitId||"none";
      message(error.message,true);
      pick.focus();
    }
  };
}

function planProgress(row,p){
  const progress=node(row,"div",undefined,"completion");
  if(!p.scheduleVisible){
    const dash=node(progress,"span","—");
    dash.title="Schedule unavailable";
    return;
  }
  if(!p.total){
    node(progress,"span","No tasks");
    return;
  }
  const bar=node(progress,"progress");
  bar.max=p.total;
  bar.value=p.done;
  bar.setAttribute("aria-label","Completed tasks");
  node(progress,"span",p.done+" / "+p.total);
  const percent=p.done===p.total?100:Math.min(99,Math.round(100*p.done/p.total));
  node(progress,"strong",percent+"%","planPercent").setAttribute("aria-hidden","true");
}

// Keep one assignment control across sizes, including while a save is pending.
function planRow(list,p,{kind,units,save,creator,lifecycle,plans}){
  const row=node(list,"div",undefined,"planRow planGrid");
  row.dataset.slug=p.slug;
  const title=node(row,"div",undefined,"planTitle");
  link(title,p.name,openPlanHref(p),"planName");
  const type=p.type==="role"?"Operation":p.type==="project"?"Project":"Campaign";
  if(lifecycle)node(title,"span",kind?labels[p.role]:type+" · "+labels[p.role],"planContext");
  const meta=node(row,"div",undefined,"planMeta");
  if(lifecycle)statusControl(meta,p,creator,save,plans);
  if(!kind)detail(meta,"Type",type,"planType");
  const finish=detail(meta,"Finish",p.scheduleVisible?dayLabel(p.finish):"—","finish");
  if(p.scheduleVisible&&p.finish)finish.classList.add("dated");
  if(!p.scheduleVisible)finish.classList.add("unavailable");
  const more=node(row,"button","⋯","planInfo");
  const fields=node(row,"div",undefined,"planDetails");
  fields.id="plan-details-"+list.childElementCount;
  more.type="button";
  more.setAttribute("aria-label","Details for "+p.name);
  more.setAttribute("aria-controls",fields.id);
  more.setAttribute("aria-expanded","false");
  more.onclick=()=>more.setAttribute("aria-expanded",String(more.getAttribute("aria-expanded")!=="true"));
  row.onkeydown=event=>{
    if(event.key==="Escape"&&more.getAttribute("aria-expanded")==="true"&&more.getClientRects().length){
      more.setAttribute("aria-expanded","false");
      more.focus();
    }
  };
  detail(fields,"My access",labels[p.role],"planAccess");
  if(units?.enabled)assignUnit(fields,p,units,save);
  detail(fields,"Updated",updatedLabel(p.edited_at),"changed");
  planAccessLinks(fields,p,creator);
  planProgress(row,p);
  node(row,"span","→","arrow").setAttribute("aria-hidden","true");
}

function portfolioFilter(tools,units,unit){
  const control=node(tools,"div",undefined,"unitFilter");
  control.title="Filter by business unit";
  const pick=unitSelect(control,units,unit,control.title,true);
  if(pick.selectedIndex<0)pick.selectedIndex=0;
  return pick;
}

function portfolioMatches(plans,unit,chosen){
  return plans.filter(p=>!unit||p.assignment!==undefined&&(p.unitId||"none")===unit)
    .filter(p=>chosen==="All"||(chosen==="Current"?p.status!=="Archived":p.status===chosen));
}

// The sheet holds draft settings. Closing it or pressing Escape leaves the list alone.
function portfolioSheet({plans,page,filter,lifecycle,search,apply}){
  const dialog=panelFor("Portfolio view");
  dialog.classList.add("portfolioSheet");
  const form=node(dialog,"form");
  function field(title,source){
    const label=node(form,"label",title);
    const select=source?source.cloneNode(true):document.createElement("select");
    if(source)select.value=source.value;
    label.append(select);
    return select;
  }
  const type=field("Initiative type");
  for(const [value,label] of Object.entries(portfolioTabs))type.add(new Option(label,value));
  type.value=page;
  const status=lifecycle&&field("Status",lifecycle.select);
  if(status)status.options[0].text="Current (excludes archived)";
  const unit=filter&&field("Business unit",filter);
  const footer=node(form,"div",undefined,"viewActions");
  const reset=node(footer,"button","Reset");
  reset.type="button";
  const show=node(footer,"button","","primary");
  show.type="submit";
  function update(){
    const chosen=status?.value??"Current";
    const matches=portfolioMatches(plans,unit?.value,chosen);
    const query=search.value.trim().toLowerCase();
    const results=matches.filter(p=>p.name.toLowerCase().includes(query));
    for(const option of type.options){
      const title=portfolioTabs[option.value];
      const count=results.filter(p=>option.value==="portfolio"||planKinds[p.type]===title).length;
      option.text=title+" ("+count+")";
      if(option.selected)show.textContent="Show "+countLabel(count,"initiative");
    }
  }
  reset.onclick=()=>{
    type.value="portfolio";
    if(status)status.value="Current";
    if(unit)unit.value="";
    update();
  };
  form.onchange=update;
  form.onsubmit=event=>{
    event.preventDefault();
    dialog.close();
    apply(type.value,unit?.value,status?.value??"Current");
  };
  update();
}

function compactPortfolio(top,search,open){
  const view=node(top,"button",undefined,"viewPicker");
  view.setAttribute("aria-haspopup","dialog");
  mark(view,"filter");
  const caption=node(view,"span",undefined,"viewCaption");
  const count=node(view,"span",undefined,"viewCount");
  view.onclick=open;
  const find=node(top,"button",undefined,"findPlans");
  find.setAttribute("aria-label","Open search");
  mark(find,"search");
  const cancel=node(top,"button","Cancel","cancelSearch");
  find.onclick=()=>{
    top.classList.add("searching");
    search.focus();
  };
  cancel.onclick=()=>{
    search.value="";
    search.dispatchEvent(new Event("input"));
    top.classList.remove("searching");
    find.focus();
  };
  search.onkeydown=e=>{
    if(e.key==="Escape"&&cancel.getClientRects().length){
      e.preventDefault();
      cancel.click();
    }
  };
  return (title,total,filtered)=>{
    caption.textContent=title;
    count.textContent=total;
    view.setAttribute("aria-label","Portfolio view and filters, "+title+", "+countLabel(total,"initiative"));
    view.classList.toggle("filtered",filtered);
    top.classList.toggle("searching",!!search.value||document.activeElement===search);
  };
}

function portfolio(plans,page,creator,units,options,save,selected,redraw,value){
  const kind=Object.keys(planKinds).find(key=>planKinds[key]===portfolioTabs[page]);
  const top=node(root,"div",undefined,"portfolioHeading");
  const types=node(top,"nav");
  types.setAttribute("aria-label","Initiative type");
  const state=history.state?.portfolio??{};
  const enabled=units?.enabled;
  const linkedUnit=selected==="unit"?value:undefined;
  const views=options&&portfolioViews(top,plans,linkedUnit?null:value||selected,options);
  const source=()=>views?views.source():plans;
  const tools=node(top,"div",undefined,"portfolioTools");
  const categories=[];
  for(const [name,title] of Object.entries(portfolioTabs)){
    const a=link(types,"","#"+name);
    a.setAttribute("aria-label",title);
    node(a,"span",title);
    if(page===name)a.setAttribute("aria-current","page");
    const count=node(a,"span",undefined,"typeCount");
    count.setAttribute("aria-hidden","true");
    categories.push({title,count,a,name});
    a.onclick=e=>{
      if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button)return;
      e.preventDefault();
      changeType(name,filter?.value,lifecycle?.select.value??"Current");
    };
  }
  const search=node(tools,"input",undefined,"planSearch");
  search.type="search";
  search.placeholder="Search initiatives";
  search.setAttribute("aria-label",kind?"Search "+planKinds[kind].toLowerCase():"Search initiatives");
  search.value=state.query||"";
  const initialUnit=linkedUnit==="none"||units?.items.some(item=>item.id===linkedUnit)?linkedUnit:state.unit;
  const filter=enabled?portfolioFilter(tools,units,initialUnit):null;
  const lifecycle=statusFilter(tools,plans,state.status??selected);
  const address=(name,status)=>"#"+name+(status==="Current"?"":"/"+status)+
    (views&&views.pick.value!=="list"?"/"+views.pick.value:"");
  function changeType(next,unit,status){
    history.pushState({portfolio:{query:search.value,unit,status}},"",address(next,status));
    redraw();
    const target=root.querySelector(".viewPicker");
    (target.getClientRects().length?target:root.querySelector(".portfolioHeading nav [aria-current]")).focus();
  }
  const compact=compactPortfolio(top,search,()=>portfolioSheet({
    plans:source(),page,filter,lifecycle,search,
    apply(next,unit,status){
      if(next!==page)return changeType(next,unit,status);
      if(filter)filter.value=unit;
      if(lifecycle)lifecycle.select.value=status;
      display();
    }
  }));
  if(creator)creationMenu(top,kind);
  const list=node(root,"div",undefined,"planList"+(kind?" typed":"")+(enabled?" hasUnits":""));
  if(lifecycle)list.classList.add("hasStatus");
  const context=lifecycle?["Status"]:kind?["My access"]:["Type","My access"];
  const head=listHead(list,"planGrid",["Initiative",...context,...(enabled?["Business unit"]:[]),"Tasks done","Finish","Updated"]);
  const rows=node(list,"div");
  const status=node(list,"p");
  status.setAttribute("role","status");
  function display(){
    const unit=filter?.value;
    const chosen=lifecycle?.select.value??"Current";
    const query=search.value.trim().toLowerCase();
    const visible=portfolioMatches(source(),unit,chosen).filter(p=>p.name.toLowerCase().includes(query));
    for(const {title,count,a,name} of categories){
      a.href=address(name,chosen);
      count.textContent=title==="All Initiatives"?visible.length:visible.filter(p=>planKinds[p.type]===title).length;
    }
    const matches=visible.filter(p=>!kind||p.type===kind);
    const isList=!views||views.pick.value==="list";
    rows.replaceChildren();
    if(isList){
      for(const p of matches)planRow(rows,p,{kind,units,save,creator,lifecycle,plans});
    }else if(matches.length)views.render(rows,matches,!!(query||unit||kind||chosen!=="Current"));
    const criteria=[];
    if(chosen!=="Current")criteria.push(chosen==="All"?"All statuses":chosen);
    if(kind)criteria.push(planKinds[kind]);
    if(unit)criteria.push(filter.selectedOptions[0].text);
    compact(criteria.join(" · ")||"All initiatives",matches.length,criteria.length>0);
    head.hidden=!isList||!matches.length;
    status.hidden=!!matches.length;
    if(lifecycle)lifecycle.note.textContent=countLabel(matches.length,"initiative")+
      (chosen==="Current"?" · Excludes archived":"");
    status.textContent=isList&&kind&&!query&&!unit&&chosen==="Current"?"No "+planKinds[kind].toLowerCase()+" yet":plans.length?"No matching initiatives. ":"No initiatives yet.";
    if(!matches.length&&(unit||query||chosen!=="Current"||kind))button(status,"Clear filters",()=>{
      search.value="";
      if(kind)return changeType("portfolio","","Current");
      if(filter)filter.selectedIndex=0;
      if(lifecycle)lifecycle.select.value="Current";
      display();
      (search.getClientRects().length?search:top.querySelector(".viewPicker")).focus();
    });
    history.replaceState({...history.state,portfolio:{query:search.value,unit,status:chosen}},"",address(page,chosen));
  }
  if(views)views.pick.onchange=()=>{
    history.pushState(history.state,"",address(page,lifecycle?.select.value??"Current"));
    display();
  };
  if(lifecycle)lifecycle.select.onchange=display;
  if(filter)filter.onchange=display;
  search.oninput=display;
  display();
  return types;
}
