// Build both directions once from the same permitted rows, before filtering or zooming.
// A workstream row is a summary, never an extra task in the graph.
function dependencyGraph(projects){
  const nodes=projects.map((project,index)=>project.rows.map(row=>({
    row,index,inputs:[],outputs:[],holds:new Set(row.unavailable?["Unavailable"]:[])
  })));
  const lookup=nodes.map(items=>new Map(items.filter(item=>item.row.anchor).map(item=>[item.row.anchor,item])));
  for(const item of nodes.flat()){
    const {row}=item;
    for(const [index,id] of row.requires??[]){
      const source=lookup[index]?.get(id);
      if(!source){item.holds.add("Unavailable");continue}
      const state=prerequisiteStatus(row.start,source.row.end,source.row.status,todayISO);
      item.inputs.push({source,state});
      if(state==="Complete"||row.status==="Done")continue;
      source.outputs.push(item);
      item.holds.add(state);
    }
    if(row.status==="Done")item.holds.clear();
  }
  return nodes;
}

function dependencyFilters(){
  if(workFilters.dependency)return;
  const menu=timeSelect(workFilters.clear.parentElement,"Filter by dependency",[
    ["","All dependencies"],["held","Blocked or waiting"],["Blocked","Blocked"],["Waiting","Waiting"],
    ["Overdue","Overdue"],["Unavailable","Unavailable"],["source","Holding up work"]
  ]);
  menu.setAttribute("aria-controls","rows");
  menu.onchange=()=>applyFilters(true);
  workFilters.clear.before(menu);
  workFilters.dependency=menu;
  workFilters.matchesDependency=({dependency:item,status},value)=>{
    if(value==="source")return item.outputs.length>0;
    if(value==="held")return status==="Blocked"||item.holds.size>0;
    if(value==="Blocked")return status==="Blocked"||item.holds.has("Blocked");
    return item.holds.has(value);
  };
}

function dependencyLabel(t){
  const children=summaries.get(t);
  const items=children?children.map(child=>child.dependency):[t.dependency];
  const held=items.filter(item=>item.holds.size);
  const affected=new Set(items.flatMap(item=>item.outputs));
  const states=["Overdue","Blocked","Unavailable","Waiting"];
  const state=states.find(value=>held.some(item=>item.holds.has(value)));
  const {title}=rows.get(t.id);
  const labels=[];
  if(state){
    const names=new Set(held.flatMap(item=>item.inputs.filter(input=>input.state===state)
      .map(input=>sections[input.source.index])));
    const projects=[...names];
    const label=projects.length?projects[0]+(projects.length>1?" +"+(projects.length-1):""):"Other project";
    const text=children&&held.length>1?held.length+" on hold":label;
    const line=add(title,"small","portfolioHold");
    add(line,"b","",state).dataset.state=state;
    line.append(" "+text);
    line.title=projects.join(", ")||"Source cannot be checked";
    labels.push(state+" · "+text);
  }
  if(affected.size){
    const text="Holds up "+affected.size+(affected.size===1?" task":" tasks");
    add(title,"small","portfolioImpact",text);
    labels.push(text);
  }
  return labels.join(", ");
}

// Traverse only open handoffs. A completed task stops the effect of a delay.
// A shared downstream task is shown once, at its shortest distance.
function downstream(start){
  const seen=new Set([start]),result=[];
  const queue=[{item:start,depth:0}];
  for(const {item,depth} of queue){
    for(const next of item.outputs){
      if(seen.has(next))continue;
      seen.add(next);
      const hop={item:next,depth:depth+1};
      result.push(hop);
      queue.push(hop);
    }
  }
  return result;
}

function dependencyDetails(parent,item){
  const {inputs,row}=item;
  function section(title){
    const list=add(parent,"section","portfolioRelations");
    add(list,"h3","",title);
    return list;
  }
  function endpoint(list,node,state,source){
    const {row,index}=node;
    const entry=add(list,"div","portfolioEndpoint");
    const identity=add(entry,"div");
    add(identity,"strong","",row.name);
    add(identity,"small","",sections[index]+" · "+state+" · Due "+shortDate(row.end));
    const open=add(entry,"a","",source?"Open source":"Open task");
    open.href=projectPath(projects[index])+"#task-"+row.anchor;
    open.setAttribute("aria-label","Open "+row.name+" in "+sections[index]);
  }
  if(inputs.length||row.unavailable){
    const list=section("Depends on");
    for(const {source,state} of inputs){
      endpoint(list,source,state,true);
      if(state!=="Complete"&&source.row.end>=row.start&&row.status!=="Done")
        add(list,"p","dateConflict","Due on or after this task starts.");
    }
    if(row.unavailable)add(list,"p","unavailableSource","Unavailable · A prerequisite cannot be checked.");
  }
  const impact=downstream(item);
  if(!impact.length)return;
  const list=section("Downstream work ("+impact.length+")");
  for(const {item:target,depth} of impact)endpoint(list,target,depth===1?"Direct":"Indirect",false);
}
