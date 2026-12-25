// Signs on rows that wait for work in another project. Gantt and Tasks share the same rows.
// linkStates supplies every state. A sign sits under the title, apart from the date warning
// beside it and the off-screen link sign at the end.
const holdOrder=["Overdue","Blocked","Unavailable","Waiting"];
const worstHold=states=>holdOrder.find(state=>states.includes(state));
const holdDetail=({state,name,projectName,due})=>state+": "+(name?name+" in "+projectName+", due "+shortDate(due):
  "a requirement in another project can’t be checked");

// What holds one row. `own` is false when only the parent's links do. Finished work isn't held.
function rowHold(t){
  const parent=plan.tasks.find(p=>p.id===t.parentId);
  if(t.status==="Done"||!hasPrerequisites(t)&&!hasPrerequisites(parent))return null;
  const unmet=linkStates(t).filter(item=>!item.met);
  if(!unmet.length)return null;
  // The same link on a parent and its subtask is one problem. The parent shows it.
  const above=new Set((parent?.prerequisites??[]).map(prerequisiteKey));
  const own=unmet.filter(item=>!item.inherited&&!(item.name&&above.has(prerequisiteKey(item))));
  const items=own.length?own:unmet;
  return {own:own.length>0,state:worstHold(items.map(item=>item.state)),details:items.map(holdDetail)};
}
function rowSigns(t,holds){
  const hold=holds.get(t.id),signs=[];
  if(hold?.own)signs.push({state:hold.state,text:"Other project",detail:hold.details.join("\n")});
  else if(hold)signs.push({text:"Held with parent task",detail:hold.state+": waits with the parent task for another project"});
  if(!branches.has(t.id)||openBranches().has(t.id))return signs;
  const inside=tasks.filter(child=>child.parentId===t.id&&holds.get(child.id)?.own);
  if(inside.length){
    const state=worstHold(inside.map(child=>holds.get(child.id).state));
    signs.push({state,inside:true,text:"Subtask · Other project",detail:state+" inside: "+inside.map(child=>child.name).join(", ")});
  }
  return signs;
}
// Rows stay in place. Only a sign that changed is replaced.
function markHeldRows(){
  const linked=planHasPrerequisites(plan);
  const holds=new Map(linked?tasks.map(t=>[t.id,rowHold(t)]):[]);
  for(const t of linked?tasks:[]){
    const parts=rows.get(t.id),signs=rowSigns(t,holds),shown=JSON.stringify(signs);
    if(!parts||shown===(parts.signs??"[]"))continue;
    parts.signs=shown;
    for(const old of parts.title.querySelectorAll(".held"))old.remove();
    parts.title.append(...signs.map(({state,inside,text,detail})=>{
      const sign=document.createElement("small");
      sign.className=inside?"held heldInside":"held";
      sign.title=detail;
      if(state)add(sign,"b","",state).dataset.state=state;
      sign.append(state?" "+text:text);
      return sign;
    }));
    parts.describe(signs.length?"on hold, "+signs.map(sign=>sign.detail.replaceAll("\n","; ")).join("; "):"");
  }
  heldRows=[...holds.values()].filter(hold=>hold?.own).length;
}
let heldRows=0;
