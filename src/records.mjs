// These views use the same record validation as the CLI and MCP.
const filters=new Map();
function namedLink(root,label,url){
  if(!url)return;
  const a=add(root,"a","textAction",label+" ↗");
  a.href=url;a.target="_blank";a.rel="noopener noreferrer";
}
const fieldNames={
  name:"Name",company:"Company",opening:"Job opening",profile:"Profile URL",jobUrl:"Job URL",tools:"Software",
  priority:"Priority /100",wave:"Wave",stage:"Stage",nextAction:"Next action",followUp:"Follow-up date",
  prospectId:"Recipient",connection:"LinkedIn invitation",followup:"LinkedIn follow-up",subject:"Email subject",
  criteria:"Acceptance criteria",due:"Due date",link:"Output URL",email:"Email",role:"Role",notes:"Notes",status:"Status",owner:"Owner"
};
function recordForm(type,old,seed={}){
  const values={...seed,...old};
  showPanel(plan.name,(old?"Edit ":"Add ")+type,type==="sequence"?"Drafts only. Review before sending.":"",palette[0][0]);
  if(type==="deliverable"&&old)deliveryEvidence(content,old);
  const {field,finish,form}=editor();
  const inputs={};
  const options=items=>items.map(x=>[x,x]);
  const choices={stage:options(stages),status:options(deliveryStates),
    owner:[["","Unassigned"],...options(plan.team.map(m=>m.name))]};
  if(type==="sequence")choices.prospectId=[["","Reusable template"],...plan.prospects.map(p=>[p.id,p.name+" · "+p.company])];
  for(const key of recordFields[type]){
    const long=["notes","criteria","connection","followup"].includes(key)||(key==="email"&&type==="sequence");
    const kind=choices[key]?"select":long?"textarea":["due","followUp"].includes(key)?"date":key==="email"?"email":"text";
    const label=type==="sequence"&&key==="email"?"Email body":fieldNames[key];
    inputs[key]=field(label,kind,values[key]||choices[key]?.[0][0]||"",{
      choices:choices[key],max:5000,required:["name","company"].includes(key),
      wide:long||["link","nextAction","subject","prospectId"].includes(key)
    });
    if(kind==="date"){inputs[key].removeAttribute("min");inputs[key].removeAttribute("max")}
    if(long)inputs[key].rows=4;
  }
  const repeat=type==="deliverable"?repeatPicker(field,values):null;
  if(type==="deliverable"){
    outputChoice(form,inputs.link);
    if(old){
      const snapshot=()=>JSON.stringify([...form.querySelectorAll("input,select,textarea")].map(el=>el.value));
      const before=snapshot();
      taskReview={dirty:()=>snapshot()!==before,busy:()=>form.hasAttribute("aria-busy"),
        message:"Discard unsaved changes to this deliverable?"};
    }
  }
  if(type==="deliverable"&&chosenWeek&&!old){
    const firstDay=bounds(plan)[0];
    inputs.due.value=chosenWeek<firstDay?firstDay:chosenWeek;
  }
  if(type==="sequence"&&values.prospectId){
    const recipient=plan.prospects.find(p=>p.id===values.prospectId);
    if(recipient?.stage==="Do not contact")add(content,"p","warning","Do not contact this person.");
  }
  if(old&&type==="prospect"){
    namedLink(content,"Profile",old.profile);namedLink(content,"Job",old.jobUrl);
    for(const event of [...old.history].reverse())add(content,"p","editInfo",event.at.slice(0,10)+" · "+event.from+" → "+event.to);
  }
  finish("Save "+type,submitter=>{
    const data=Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value]));
    if(submitter?.classList.contains("acceptDelivery"))data.status="Accepted";
    if(old)data.id=old.id;
    const next=editRecord(editableWeek(),type,data);
    if(!old)filters.delete(section);
    if(repeat?.value){
      const id=old?.id??next.deliverables.at(-1).id;
      commit(validatePlan(scheduleSeries(next,"deliverables",id,repeat.value)));
    }else commit(next);
  });
  if(type==="deliverable"&&old?.status==="In review"){
    const accept=add(form.querySelector(".editActions"),"button","acceptDelivery","Accept deliverable");
    accept.type="submit";
    accept.title="Save changes and mark this deliverable accepted";
    inputs.status.addEventListener("change",()=>{accept.hidden=inputs.status.value!=="In review"});
  }
}
function drawMetrics(root){
  const a=analytics(scopedPlan);
  metricStrip(root,a.stages?
    [["Prospects",a.prospects],["Drafts",a.sequences],["Replied",a.stages.Replied],["Booked",a.stages["Demo booked"]]]:
    [["Deliverables",a.total],["In review",a.states["In review"]],["Accepted",a.states.Accepted],["Blocked",a.states.Blocked]]);
}
function drawActivity(root){
  const area=add(root,"div","activeWork");
  const ordered=tasks.slice().sort((a,b)=>a.end.localeCompare(b.end));
  add(area,"h3","","Work in progress and blockers");
  add(area,"p","helper","Based on saved task status. Refresh to see updates from other editors.");
  function entries(list,empty){
    if(!list.length)return add(area,"p","helper",empty);
    columnHead(area,"activityGrid",[["","Work item"],["activityOwner","Assigned to"],["activityState","Status"],["activityDate","Dates"]]);
    for(const t of list){
      const owner=t.assignee||"Unassigned";
      const row=button(area,"activityRow activityGrid",[t.name,"Assigned to "+owner,t.status,rangeLabel(t)].join(", "),()=>showTask(t));
      const title=add(row,"span");
      add(title,"b","",t.name);
      const parent=t.parentId ? tasks.find(task=>task.id===t.parentId) : null;
      add(title,"small","",parent?t.group+" · "+parent.name:t.group);
      labeledValue(row,"span","activityOwner","Assigned to",owner);
      add(row,"span","activityState",t.status);
      labeledValue(row,"span","activityDate","Dates",rangeLabel(t));
    }
  }
  entries(ordered.filter(t=>t.status==="In progress"||t.status==="Blocked"),"No work marked in progress or blocked.");
  add(area,"h3","","Open milestones");
  entries(ordered.filter(t=>t.kind==="decision"&&t.status!=="Done"),"No open milestones.");
}
function deliveryTable(list,items,writable){
  const table=add(list,"table","deliveryTable");
  table.setAttribute("aria-label","Deliverables");
  const head=add(add(table,"thead"),"tr");
  for(const name of ["Deliverable","Owner","Due","Status","Link"])add(head,"th","",name).scope="col";
  const body=add(table,"tbody");
  for(const item of items){
    const row=add(body,"tr","recordLine");
    const title=add(row,"th");
    title.scope="row";
    action(title,item.name,()=>reviewDelivery(item),"itemTitle");
    const repeat=chosenWeek&&item.due&&item.due<chosenWeek?"Carried over":cadences.get(item.cadence);
    if(repeat)add(title,"small","repeatHint",repeat);
    labeledValue(row,"td","itemOwner","Owner",item.owner||"Unassigned");
    const due=labeledValue(row,"td","itemDue","Due",shortDate(item.due));
    if(item.due&&item.due<todayISO&&item.status!=="Accepted"){
      due.classList.add("late");
      due.title="Past due";
    }
    const status=add(row,"td","itemState");
    status.dataset.state=item.status;
    if(writable){
      const menu=add(status,"select");
      menu.setAttribute("aria-label","Status for "+item.name+(item.cadence&&item.due?" due "+shortDate(item.due):""));
      for(const name of deliveryStates)add(menu,"option","",name).value=name;
      menu.value=item.status;
      menu.onchange=()=>commit(editRecord(editableWeek(),"deliverable",{id:item.id,status:menu.value}));
    }else add(status,"span","",item.status);
    const link=add(row,"td","itemLink");
    if(outputAddress(item.link)){
      namedLink(link,"Open",item.link);
      link.firstChild.setAttribute("aria-label","Open "+item.name);
    }else link.textContent="—";
  }
}
function editRecords(root,top,key){
  if(key==="analytics")return drawAnalytics(root);
  if(key.startsWith("custom-"))return drawTabItems(root,top,plan.tabs.find(tab=>tab.id===key));
  const type=key==="pipeline"?"prospect":key.slice(0,-1);
  const items=scopedPlan[type+"s"];
  const writable=tabLevel(key)==="edit";
  if(writable&&type!=="deliverable")viewAction(top,"Add "+type,()=>recordForm(type));
  const people=new Map(plan.prospects?.map(p=>[p.id,p]));
  const state=filters.get(key)||{query:"",filter:"",wave:"",page:0};
  filters.set(key,state);
  const controls=add(root,"div","viewFilters filters");
  const search=add(controls,"input");
  search.type="search";search.placeholder="Search "+key;
  search.setAttribute("aria-label","Search "+key);search.value=state.query;
  search.oninput=()=>{state.query=search.value;state.page=0;refresh()};
  const delivery=type==="deliverable";
  const group=delivery?add(controls,"div","deliveryChoices"):controls;
  function filter(label,values,field){
    const select=add(group,"select");
    select.setAttribute("aria-label",label);
    add(select,"option","",label).value="";
    const totals=field==="filter"&&key==="pipeline"?analytics(scopedPlan).stages:null;
    for(const v of values)add(select,"option","",totals?v+" ("+totals[v]+")":v).value=v;
    select.value=state[field]||"";
    select.onchange=()=>{
      state[field]=select.value;
      state.page=0;
      if(delivery)refresh();
      else recordView(key);
    };
  }
  if(type==="prospect"){
    filter("All stages",stages,"filter");
    const waves=new Set(items.map(p=>p.wave).filter(Boolean));
    if(!waves.has(state.wave))state.wave="";
    if(waves.size>1||(waves.size&&items.some(p=>!p.wave)))filter("All waves",waves,"wave");
  }else if(type==="deliverable"){
    filter("All statuses",deliveryStates,"filter");
    const owners=new Set(items.map(item=>item.owner||"Unassigned"));
    if(state.owner&&!owners.has(state.owner))state.owner="";
    filter("All owners",owners,"owner");
    filter("Due date",["Overdue","Today","Next 7 days","No date"],"due");
    top.parentElement.classList.add("libraryHeading");
    controls.classList.add("deliveryFilters");
  }
  if(type!=="deliverable")controls.classList.add("campaignFilters");
  const count=add(controls,"small");
  const update=delivery?libraryFilterToggle(controls,...group.querySelectorAll("select")):null;
  if(delivery&&writable)viewAction(controls,"Add deliverable",()=>recordForm(type),"plus","Deliverable");
  const list=add(root,"div","recordList");
  function refresh(){
    update?.();
    const query=state.query.trim().toLowerCase();
    const matches=items.filter(row=>{
      const p=people.get(row.prospectId);
      if(state.filter&&state.filter!==(row.stage||row.status))return false;
      if(state.wave&&row.wave!==state.wave)return false;
      if(delivery&&!dueMatch(row,state.due))return false;
      if(state.owner&&(row.owner||"Unassigned")!==state.owner)return false;
      return !query||[...Object.values(row),p?.name,p?.company].join(" ").toLowerCase().includes(query);
    });
    const size=25;
    state.page=Math.max(0,Math.min(state.page,Math.ceil(matches.length/size)-1));
    const offset=state.page*size;
    count.textContent=matches.length?(offset+1)+"–"+Math.min(offset+size,matches.length)+" of "+matches.length:"0 results";
    if(delivery&&matches.length<=size)count.textContent=matches.length+" "+(matches.length===1?"result":"results");
    list.replaceChildren();
    if(!matches.length)add(list,"p",items.length?"helper":"helper requestPlaceholder",items.length?"No matches. Change your filters.":"Add your first "+type+" to get started.");
    const page=matches.slice(offset,offset+size);
    if(type==="deliverable"&&page.length)deliveryTable(list,page,writable);
    else if(page.length)campaignTable(list,page,key,people,writable);
    if(matches.length>size){
      const pager=add(list,"div","controls");
      for(const [name,delta] of [["Previous",-1],["Next",1]]){
        const control=action(pager,name,()=>{state.page+=delta;refresh();controls.scrollIntoView({block:"start"})});
        control.disabled=state.page+delta<0||(state.page+delta)*size>=matches.length;
      }
    }
  }
  refresh();
}
