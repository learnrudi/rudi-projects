const portfolioTabs={portfolio:"All Initiatives",projects:"Projects",campaigns:"Campaigns",operations:"Operations"};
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
      (focus||root.querySelector(".planSearch"))?.focus();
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
function planRow(list,p,{kind,units,save,creator}){
  const row=node(list,"div",undefined,"planRow planGrid");
  row.dataset.slug=p.slug;
  link(row,p.name,openPlanHref(p),"planName");
  const meta=node(row,"div",undefined,"planMeta");
  if(!kind)detail(meta,"Type",p.type==="role"?"Operation":p.type==="project"?"Project":"Campaign","planType");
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
  mark(control,"filter");
  const pick=unitSelect(control,units,unit,control.title,true);
  if(pick.selectedIndex<0)pick.selectedIndex=0;
  return pick;
}

function portfolio(plans,page,creator,units,canCombine,save){
  const kind=Object.keys(planKinds).find(key=>planKinds[key]===portfolioTabs[page]);
  const top=node(root,"div",undefined,"portfolioHeading");
  const types=node(top,"nav");
  types.setAttribute("aria-label","Initiative type");
  const state=history.state?.portfolio??{};
  const enabled=units?.enabled;
  const tools=node(top,"div",undefined,"portfolioTools");
  const categories=[];
  for(const [name,title] of Object.entries(portfolioTabs)){
    const a=link(types,"","#"+name);
    a.setAttribute("aria-label",title);
    const compact={portfolio:"All",operations:"Ops"}[name];
    node(a,"span",title,compact?"longType":"typeName");
    if(compact)node(a,"span",compact,"shortType");
    if(page===name)a.setAttribute("aria-current","page");
    const count=node(a,"span",undefined,"typeCount");
    count.setAttribute("aria-hidden","true");
    categories.push({title,count});
  }
  const search=node(tools,"input",undefined,"planSearch");
  search.type="search";
  search.placeholder="Search";
  search.setAttribute("aria-label",kind?"Search "+planKinds[kind].toLowerCase():"Search initiatives");
  search.value=state.query||"";
  const filter=enabled?portfolioFilter(tools,units,state.unit):null;
  if(!kind&&canCombine){
    const gantt=link(tools,"",canCombine===true?home+"/portfolio":canCombine,"ganttLink");
    gantt.title="All initiatives you own";
    gantt.setAttribute("aria-label","Portfolio Gantt");
    node(gantt,"span","Portfolio ");
    gantt.append("Gantt");
    node(gantt,"span"," →");
  }
  if(creator)creationMenu(top,kind);
  const active=filter?button(root,"",()=>{
    filter.selectedIndex=0;
    display();
    filter.focus();
  },"activeUnit"):null;
  const list=node(root,"div",undefined,"planList"+(kind?" typed":"")+(enabled?" hasUnits":""));
  const head=listHead(list,"planGrid",["Initiative",...(kind?[]:["Type"]),"My access",...(enabled?["Business unit"]:[]),"Tasks done","Finish","Updated"]);
  const rows=node(list,"div");
  const status=node(list,"p");
  status.setAttribute("role","status");
  function display(){
    const unit=filter?.value;
    if(active){
      active.hidden=!unit;
      if(unit){
        const name=filter.selectedOptions[0].text;
        active.textContent=name+"  ×";
        active.setAttribute("aria-label","Clear business unit filter: "+name);
      }
    }
    const visible=plans.filter(p=>!unit||p.assignment!==undefined&&(p.unitId||"none")===unit);
    for(const {title,count} of categories)
      count.textContent=title==="All Initiatives"?visible.length:visible.filter(p=>planKinds[p.type]===title).length;
    rows.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const p of visible)if((!kind||p.type===kind)&&p.name.toLowerCase().includes(query))planRow(rows,p,{kind,units,save,creator});
    head.hidden=!rows.childElementCount;
    status.hidden=!!rows.childElementCount;
    status.textContent=kind&&!query&&!unit?"No "+planKinds[kind].toLowerCase()+" yet":plans.length?"No matching initiatives. ":"No initiatives yet.";
    if(unit||query)button(status,"Clear filters",()=>{
      if(filter)filter.selectedIndex=0;
      search.value="";
      display();
      search.focus();
    });
    history.replaceState({...history.state,portfolio:{query:search.value,unit}},"");
  }
  if(filter)filter.onchange=display;
  search.oninput=display;
  display();
  return types;
}
