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
  const pick=unitSelect(row,units,plan.unitId,label);
  pick.onchange=async()=>{
    const target=units.items.find(item=>item.id===pick.value);
    pick.disabled=true;
    try{
      await save("assignUnit",{slug:plan.slug,assignment:plan.assignment,version:units.version,
        id:target?.id??null,revision:target?.revision},plan.name+" · "+(target?.name||"No business unit"));
      const next=Array.from(root.querySelectorAll(".unitPick")).find(el=>el.getAttribute("aria-label")===label);
      (next||root.querySelector(".planSearch"))?.focus();
    }catch(error){
      pick.disabled=false;
      pick.value=plan.unitId||"none";
      message(error.message,true);
      pick.focus();
    }
  };
}

function planRow(list,p,kind,units,save){
  const row=node(list,"div",undefined,"planRow planGrid");
  link(row,p.name,openPlanHref(p),"planName");
  const meta=node(row,"div",undefined,"planMeta");
  if(!kind)detail(meta,"Type",p.type==="role"?"Operation":p.type==="project"?"Project":"Campaign");
  detail(meta,"My access",labels[p.role]);
  if(units?.enabled)assignUnit(row,p,units,save);
  const progress=node(row,"div",undefined,"completion");
  if(!p.scheduleVisible)node(progress,"span","—").title="Schedule unavailable";
  else if(p.total){
    const bar=node(progress,"progress");
    bar.max=p.total;
    bar.value=p.done;
    bar.setAttribute("aria-label","Completed tasks");
    node(progress,"span",p.done+" / "+p.total);
  }else node(progress,"span","No tasks");
  const dates=node(row,"div",undefined,"planDates");
  detail(dates,"Finish",p.scheduleVisible?dayLabel(p.finish):"—","finish");
  detail(dates,"Updated",updatedLabel(p.edited_at),"changed");
  node(row,"span","→","arrow").setAttribute("aria-hidden","true");
}

function portfolio(plans,page,creator,units,canCombine,save){
  const kind=Object.keys(planKinds).find(key=>planKinds[key]===portfolioTabs[page]);
  const top=node(root,"div",undefined,"pageHeading portfolioHeading");
  const types=node(top,"nav");
  types.setAttribute("aria-label","Initiative type");
  const state=history.state?.portfolio??{};
  const enabled=units?.enabled;
  const tools=node(root,"div",undefined,"portfolioTools");
  const filter=enabled?unitSelect(tools,units,state.unit,"Filter by business unit",true):null;
  if(filter?.selectedIndex<0)filter.selectedIndex=0;
  const categories=[];
  for(const [name,title] of Object.entries(portfolioTabs)){
    const a=link(types,title,"#"+name);
    if(page===name)a.setAttribute("aria-current","page");
    const count=node(a,"span");
    count.setAttribute("aria-hidden","true");
    categories.push({title,count});
  }
  if(creator)creationMenu(top,kind);
  if(!kind&&canCombine)link(tools,"Portfolio Gantt →",canCombine===true?home+"/portfolio":canCombine,"ganttLink").title="All initiatives you own";
  const search=node(tools,"input",undefined,"planSearch");
  search.type="search";
  search.placeholder="Search";
  search.setAttribute("aria-label",kind?"Search "+planKinds[kind].toLowerCase():"Search initiatives");
  search.value=state.query||"";
  const list=node(root,"div",undefined,"planList"+(kind?" typed":"")+(enabled?" hasUnits":""));
  const head=listHead(list,"planGrid",["Initiative",...(kind?[]:["Type"]),"My access",...(enabled?["Business unit"]:[]),"Tasks done","Finish","Updated"]);
  const rows=node(list,"div");
  const status=node(list,"p");
  status.setAttribute("role","status");
  function display(){
    const unit=filter?.value;
    const visible=plans.filter(p=>!unit||p.assignment!==undefined&&(p.unitId||"none")===unit);
    for(const {title,count} of categories)
      count.textContent=title==="All Initiatives"?visible.length:visible.filter(p=>planKinds[p.type]===title).length;
    rows.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const p of visible)if((!kind||p.type===kind)&&p.name.toLowerCase().includes(query))planRow(rows,p,kind,units,save);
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
