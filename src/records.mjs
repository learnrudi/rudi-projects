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
  const {field,finish}=editor();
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
  finish("Save "+type,()=>{
    const data=Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.value]));
    if(old)data.id=old.id;
    const next=editRecord(editableWeek(),type,data);
    if(!old)filters.delete(section);
    if(repeat?.value){
      const id=old?.id??next.deliverables.at(-1).id;
      commit(validatePlan(scheduleSeries(next,"deliverables",id,repeat.value)));
    }else commit(next);
  });
}
function drawMetrics(root){
  const a=analytics(scopedPlan);
  metricStrip(root,plan.type==="campaign"?
    [["Prospects",a.prospects],["Companies",a.companies],["With drafts",a.withDrafts],["Sequences",a.sequences]]:
    [["Deliverables",a.total],["In review",a.states["In review"]],["Accepted",a.states.Accepted],["Blocked",a.states.Blocked]]);
}
function drawActivity(root){
  const area=add(root,"div","activeWork");
  const ordered=tasks.slice().sort((a,b)=>a.end.localeCompare(b.end));
  add(area,"h3","","Work in progress and blockers");
  add(area,"p","helper","Based on saved task status. Refresh to see updates from other editors.");
  function entries(list,empty){
    if(!list.length)add(area,"p","helper",empty);
    for(const t of list){
      const owner=t.assignee||"Unassigned";
      const row=button(area,"activityRow",[t.name,owner,t.status,rangeLabel(t)].join(", "),()=>showTask(t));
      const title=add(row,"span");
      add(title,"b","",t.name);
      const parent=t.parentId ? tasks.find(task=>task.id===t.parentId) : null;
      add(title,"small","",parent?t.group+" · "+parent.name:t.group);
      add(row,"span","",owner);
      add(row,"span","",t.status);
      add(row,"span","",rangeLabel(t));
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
    if(writable)action(title,item.name,()=>recordForm("deliverable",item),"itemTitle");
    else add(title,"span","itemTitle",item.name);
    const repeat=chosenWeek&&item.due&&item.due<chosenWeek?"Carried over":cadences.get(item.cadence);
    if(repeat)add(title,"small","repeatHint",repeat);
    const owner=add(row,"td","itemOwner",item.owner||"Unassigned");
    owner.title=owner.textContent;
    const due=add(row,"td","itemDue",item.due?shortDate(item.due):"—");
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
    if(item.link){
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
  if(writable)viewAction(top,"Add "+type,()=>recordForm(type));
  const people=new Map(plan.prospects?.map(p=>[p.id,p]));
  const state=filters.get(key)||{query:"",filter:"",wave:"",page:0};
  filters.set(key,state);
  if(key==="pipeline"){
    const totals=analytics(plan).stages;
    const strip=add(root,"div","stageBar");
    for(const stage of stages){
      const btn=action(strip,stage+" · "+totals[stage],()=>{
        state.filter=state.filter===stage?"":stage;state.page=0;recordView(key);
      },"stageChoice");
      btn.setAttribute("aria-pressed",String(stage===state.filter));
    }
  }
  const controls=add(root,"div","viewFilters filters");
  const search=add(controls,"input");
  search.type="search";search.placeholder=type==="prospect"?"Name, company, role or software":"Search "+key;
  search.setAttribute("aria-label","Search "+key);search.value=state.query;
  search.oninput=()=>{state.query=search.value;state.page=0;refresh()};
  function filter(label,values,field){
    const select=add(controls,"select");
    select.setAttribute("aria-label",label);
    add(select,"option","",label).value="";
    for(const v of values)add(select,"option","",v).value=v;
    select.value=state[field]||"";
    select.onchange=()=>{state[field]=select.value;state.page=0;recordView(key)};
  }
  if(type==="prospect"){
    filter("All stages",stages,"filter");
    filter("All waves",new Set(items.map(p=>p.wave).filter(Boolean)),"wave");
  }else if(type==="deliverable"){
    filter("All statuses",deliveryStates,"filter");
    const owners=new Set(items.map(item=>item.owner||"Unassigned"));
    if(state.owner&&!owners.has(state.owner))state.owner="";
    filter("All owners",owners,"owner");
  }
  const count=add(controls,"small");
  const list=add(root,"div","recordList");
  function refresh(){
    const query=state.query.trim().toLowerCase();
    const matches=items.filter(row=>{
      const p=people.get(row.prospectId);
      if(state.filter&&state.filter!==(row.stage||row.status))return false;
      if(state.wave&&row.wave!==state.wave)return false;
      if(state.owner&&(row.owner||"Unassigned")!==state.owner)return false;
      return !query||[...Object.values(row),p?.name,p?.company].join(" ").toLowerCase().includes(query);
    });
    const size=25;
    state.page=Math.max(0,Math.min(state.page,Math.ceil(matches.length/size)-1));
    const offset=state.page*size;
    count.textContent=matches.length?(offset+1)+"–"+Math.min(offset+size,matches.length)+" of "+matches.length:"0 results";
    list.replaceChildren();
    if(!matches.length)add(list,"p","helper",items.length?"No matches. Change your filters.":"Add your first "+type+" to get started.");
    const page=matches.slice(offset,offset+size);
    if(type==="deliverable"&&page.length)deliveryTable(list,page,writable);
    else for(const row of page){
      const person=people.get(row.prospectId);
      const line=add(list,"div","recordLine");
      const edit=action(line,"",()=>recordForm(type,row),"recordMain");
      edit.disabled=!writable;
      const title=add(edit,"span");
      add(title,"b","",row.name);
      const sub=type==="prospect"?row.company+" · "+(row.role||row.opening):
        type==="sequence"?(person?person.name+" · "+person.company:"Reusable template"):row.owner||"Unassigned";
      add(title,"small","",sub);
      if(type==="prospect"){
        add(edit,"span","",key==="pipeline"?[row.nextAction||"No next action",row.followUp].filter(Boolean).join(" · "):row.opening||row.wave);
        add(edit,"small","",key==="pipeline"?row.owner||"Unassigned":row.priority||"—");
        if(key==="pipeline"){
          const stage=add(line,"select");
          stage.disabled=!writable;
          stage.setAttribute("aria-label","Stage for "+row.name);
          for(const s of stages)add(stage,"option","",s).value=s;
          stage.value=row.stage;
          stage.onchange=()=>commit(editRecord(plan,"prospect",{id:row.id,stage:stage.value}));
        }else{
          add(edit,"small","",row.stage);
          if(!viewKeys().includes("sequences"))continue;
          const drafts=plan.sequences.filter(s=>s.prospectId===row.id);
          action(line,drafts.length?"View drafts":"Draft sequence",()=>{
            if(drafts.length===1)return recordForm("sequence",drafts[0]);
            if(!drafts.length)return recordForm("sequence",null,{name:row.name+" outreach",prospectId:row.id});
            filters.set("sequences",{query:row.name,filter:"",wave:"",page:0});selectSection("sequences");
          });
        }
      }else if(type==="sequence"){
        add(edit,"span","previewText",row.connection||row.followup||row.subject||row.email);
        add(edit,"small","",person?.stage==="Do not contact"?"Do not contact":"Draft");
      }
    }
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
