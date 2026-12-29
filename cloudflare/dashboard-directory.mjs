// Carry view choices only through a successful dashboard refresh. Never persist roster data.
let resumeDirectory;
const teamCompare=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"}).compare;
const teamType=m=>m.type==="agent"?"AI agent":"Person";

function teamModel(input,units,settings,view,save){
  const visible=input.filter(p=>p.teamVisible);
  const plans=visible.map(p=>({...p,choice:(visible.some(q=>q!==p&&q.name===p.name)?p.name+" · "+p.slug:p.name)+(p.status==="Archived"?" · Archived":"")}))
    .sort((a,b)=>teamCompare(a.choice,b.choice));
  const profiles=new Map(),identities=new Map(),rows=[];
  for(const p of plans)for(const m of p.members){
    if(m.profileId){
      if(!profiles.has(m.profileId))profiles.set(m.profileId,{...m,sourceLabel:m.directoryName+" · "+teamType(m)+" · "+p.choice});
      if(typeof m.identity==="number")identities.set(m.profileId,m.identity);
    }
    rows.push({p,m,name:m.directoryName||m.name,type:m.type==="agent"?"Agent":"Human",title:m.title||"",
      role:m.role||"",group:m.teamGroup||"",supervisor:m.supervisor||"",unit:p.unitId||"unassigned",initiative:p.slug});
  }
  const keys=new Map();
  for(const row of rows){
    const {m,name,p}=row;
    // A verified sign-in can connect multiple placements. A name never can.
    const identity=identities.get(m.profileId)??m.identity??m.profileId??row;
    if(!keys.has(identity))keys.set(identity,m.profileId||JSON.stringify([p.slug,m.name]));
    row.key=keys.get(identity);
    const unit=units?.items.find(item=>item.id===p.unitId);
    row.search=[name,m.name,teamType(m),row.type,row.title,p.name,row.role,row.group,row.supervisor,unit?.name].join(" ").toLowerCase();
  }
  const choices=(key,items)=>[...new Set([...items,...rows.map(row=>row[key])].filter(Boolean))];
  return {plans,profiles,rows,view,save,roles:choices("role",settings?.roles||[]),
    groups:choices("group",settings?.groups||[])};
}
function directoryState(filter,value){
  if(resumeDirectory?.hash===location.hash)return resumeDirectory;
  const view={hash:location.hash,query:"",filters:{},sort:"",plan:"",unit:""};
  let decoded;
  try{decoded=decodeURIComponent(value??"")}catch{view.invalid=true;return view}
  if(filter==="initiative"){
    if(!decoded)view.invalid=true;
    view.plan=decoded;
  }else if(["type","role","group"].includes(filter))view.filters[filter]=decoded;
  return view;
}
function reflectTeamScope(view){
  view.hash=view.plan?"#team/initiative/"+encodeURIComponent(view.plan):"#team";
  if(view.hash!==location.hash)history.replaceState(null,"",view.hash);
}
function teamScope(p,view){
  return (view.archived||p.status!=="Archived"||p.slug===view.plan)&&(!view.plan||p.slug===view.plan)&&(!view.unit||(p.unitId||"unassigned")===view.unit);
}
function teamRows({rows,view}){
  const query=view.query.trim().toLowerCase();
  const filters=Object.entries(view.filters);
  const groups=new Map();
  for(const row of rows){
    if(!teamScope(row.p,view)||!row.search.includes(query)||filters.some(([key,val])=>row[key]!==val))continue;
    if(!groups.has(row.key))groups.set(row.key,[]);
    groups.get(row.key).push(row);
  }
  function summarize(items,key){
    const values=new Set(items.map(row=>row[key]));
    return values.size===1?items[0][key]||"—":countLabel(values.size,key);
  }
  const list=Array.from(groups.values(),items=>({
    items,name:items[0].name,type:teamType(items[0].m),role:summarize(items,"role"),group:summarize(items,"group"),
    initiative:items.length===1?items[0].p.choice:countLabel(items.length,"initiative"),supervisor:summarize(items,"supervisor")
  }));
  const [key,direction]=view.sort.split("-");
  if(key)list.sort((a,b)=>(direction?-1:1)*teamCompare(a[key],b[key])||teamCompare(a.name,b.name));
  return list;
}

function assignmentRow(body,model,row,nested){
  const {p,m,role,group,supervisor}=row;
  const line=node(body,"tr",undefined,(nested?"assignment":"profile")+" teamAssignment");
  const cell=node(line,"td",undefined,"personName");
  if(writableTeam(p)){
    const edit=button(cell,nested?"":row.name,()=>assignmentEditor(model,row,false,edit),nested?"assignmentEdit":"teamName");
    edit.setAttribute("aria-label","Edit "+m.name+" on "+p.choice);
    edit.title=[m.name,m.title,p.choice].filter(Boolean).join(" · ");
    if(nested)mark(edit,"edit");
  }else{
    const open=link(cell,nested?"Open profile":row.name,profileHref(m),"openPerson");
    open.title="Open "+m.name+" in "+p.choice;
  }
  node(line,"td",nested?"":teamType(m),"memberType");
  function field(cls,key,value){
    const td=node(line,"td",undefined,cls);
    if(key==="supervisor"){
      if(m.type!=="agent"){td.textContent="—";return}
      node(td,"span","Supervisor","mobileLabel");
    }
    if(writableTeam(p)&&(m.type!=="agent"||m.supervisor))quickTeamField(td,model,row,key);
    else node(td,"span",value||(key==="supervisor"?"Needs supervisor":"—"));
  }
  field("memberRole","role",role);
  field("memberGroup assignmentGroup","teamGroup",group);
  if(!model.view.plan){
    const jump=link(node(line,"td",undefined,"personPlan"),p.choice,"#team/initiative/"+encodeURIComponent(p.slug));
    jump.setAttribute("aria-label","View team for "+p.choice);
  }
  field("supervisor","supervisor",supervisor);
}

function teamProfile(body,model,entry){
  const {view}=model;
  const {name,type,items}=entry;
  if(items.length===1)return assignmentRow(body,model,items[0],false);
  const {key,m}=items[0];
  const expanded=view.open===key;
  const line=node(body,"tr",undefined,expanded?"profile expanded":"profile");
  function toggle(useCount){
    view.open=expanded?null:key;
    model.render();
    model.toggles.get(key)[useCount?1:0].focus({preventScroll:true});
  }
  const identity=button(node(line,"td",undefined,"personName"),name,()=>toggle(false),"teamName");
  identity.setAttribute("aria-label","Assignments for "+name);
  node(line,"td",type,"memberType");
  node(line,"td",entry.role,"memberRole");
  node(line,"td",entry.group,"memberGroup assignmentGroup");
  const count=button(node(line,"td",undefined,"personPlan"),entry.initiative,()=>toggle(true),"teamCount");
  count.setAttribute("aria-label",name+" · "+entry.initiative);
  for(const control of [identity,count])control.setAttribute("aria-expanded",expanded);
  model.toggles.set(key,[identity,count]);
  const supervisor=node(line,"td",undefined,"supervisor");
  if(m.type==="agent")node(supervisor,"span","Supervisor","mobileLabel");
  node(supervisor,"span",entry.supervisor);
  if(expanded)for(const row of items)assignmentRow(body,model,row,true);
}

function teamResults(parent,model){
  const {view}=model;
  const columns=[["name","Name","personName"],["type","Type","memberType"],["role","Role","memberRole"],
    ["group","Group","memberGroup"],["initiative","Initiative","personPlan"],["supervisor","Supervisor","supervisor"]]
    .filter(([key])=>!view.plan||key!=="initiative");
  const rows=teamRows(model);
  const count=new Set(rows.flatMap(entry=>entry.items.map(row=>row.p.slug))).size;
  const status=node(parent,"div",undefined,"directoryStatus teamStatus");
  const total=node(status,"span",countLabel(rows.length,"member")+" · "+countLabel(count,"initiative"));
  total.setAttribute("role","status");
  if(model.plans.some(p=>p.status==="Archived")){
    const label=node(status,"label",undefined,"teamArchive");
    const toggle=node(label,"input");
    toggle.type="checkbox";
    toggle.checked=!!view.archived;
    node(label,"span","Include archived");
    toggle.onchange=()=>{
      view.archived=toggle.checked;
      view.open=null;
      if(!view.archived&&model.plans.some(p=>p.slug===view.plan&&p.status==="Archived")){
        view.plan="";
        reflectTeamScope(view);
      }
      model.draw();
      model.list.querySelector(".teamArchive input").focus();
    };
  }
  if(view.filters.group!==undefined)node(status,"span",view.filters.group||"No group");
  if(view.query||view.plan||view.unit||Object.keys(view.filters).length){
    button(status,"Clear filters",()=>{
      Object.assign(view,{filters:{},query:"",plan:"",unit:"",open:null});
      reflectTeamScope(view);
      model.draw();
      model.list.querySelector("input").focus();
    },"directoryReset");
  }
  if(!rows.length)return node(parent,"p","No matching team members.");
  const sort=teamPick(status,"Sort team by",[["","Sort by"],
    ...columns.flatMap(([key,name])=>[[key,name+" ↑"],[key+"-desc",name+" ↓"]])],view.sort);
  sort.className="directorySort";
  sort.onchange=()=>{view.sort=sort.value;model.render();parent.querySelector(".directorySort").focus()};
  const table=node(parent,"table",undefined,"directoryTable teamRoster"+(view.plan?" scoped":""));
  table.setAttribute("aria-label","Team assignments");
  const head=table.createTHead().insertRow();
  for(const [key,title,cls] of columns){
    const th=node(head,"th",undefined,cls);
    th.scope="col";
    if(view.sort.split("-")[0]===key)th.setAttribute("aria-sort",view.sort===key?"ascending":"descending");
    const header=button(th,title,()=>{
      view.sort=view.sort===key?key+"-desc":key;
      model.render();
      parent.querySelector("th."+cls+" button").focus({preventScroll:true});
    });
    header.setAttribute("aria-label","Sort by "+title.toLowerCase());
  }
  const body=table.createTBody();
  for(const entry of rows)teamProfile(body,model,entry);
}

function teamControls(model,units){
  const {list,view,plans}=model;
  list.replaceChildren();
  const tools=node(list,"div",undefined,"directoryTools teamTools");
  const find=node(tools,"input");
  find.type="search";
  find.placeholder="Search team";
  find.setAttribute("aria-label",find.placeholder);
  find.value=view.query;
  const update=()=>{view.open=null;model.render()};
  find.oninput=()=>{view.query=find.value;update()};
  function filter(key,title,choices){
    const pick=teamPick(tools,"Filter by team "+key,[["",title],...choices]);
    const value=view.filters[key];
    if(value!==undefined){
      if(!choices.some(([id])=>id===value))pick.add(new Option(value||"No role",value));
      pick.selectedIndex=Array.from(pick.options).findIndex(o=>o.index>0&&o.value===value);
    }
    pick.onchange=()=>{
      if(pick.selectedIndex)view.filters[key]=pick.value;
      else delete view.filters[key];
      update();
    };
  }
  filter("type","All types",[["Human","Person"],["Agent","AI agent"]]);
  filter("role","All roles",model.roles.map(role=>[role,role]));
  const scope=teamPick(tools,"Filter by team initiative",[["","All initiatives"]]);
  function group(label,items){
    const opt=node(scope,"optgroup");
    opt.label=label;
    for(const [id,title] of items)opt.append(new Option(title,id));
  }
  if(units?.enabled)group("Business units",[...units.items.map(u=>["unit:"+u.id,u.name]),["unit:unassigned","Unassigned"]]);
  group("Initiatives",plans.filter(p=>p.status!=="Archived"||view.archived).map(p=>[p.slug,p.choice]));
  scope.value=view.plan||(view.unit?"unit:"+view.unit:"");
  scope.onchange=()=>{
    view.unit=scope.value.startsWith("unit:")?scope.value.slice(5):"";
    view.plan=view.unit?"":scope.value;
    if(view.plan&&view.sort.startsWith("initiative"))view.sort="";
    reflectTeamScope(view);
    update();
  };
  const add=button(tools,"Add to initiative",()=>assignmentEditor(model,null,false,add),"teamAdd");
  add.setAttribute("aria-label","Add to initiative");
  const results=node(list,"div");
  model.render=()=>{
    scope.title=scope.selectedOptions[0]?.text||"";
    add.hidden=!plans.some(p=>teamScope(p,view)&&writableTeam(p));
    results.replaceChildren();
    model.toggles=new Map();
    teamResults(results,model);
  };
  model.render();
}
function directoryTools(parent,plans,units,save,settings,filter,value){
  const view=directoryState(filter,value);
  if(view===resumeDirectory&&view.plan)reflectTeamScope(view);
  resumeDirectory=undefined;
  async function change(action,data,notice,plan){
    resumeDirectory=plan?{...view,filters:{},plan,query:"",unit:"",open:null,sort:""}:view;
    try{return await save(action,data,notice)}
    finally{resumeDirectory=undefined}
  }
  const model=teamModel(plans,units,settings,view,change);
  if(view.plan&&model.plans.some(p=>p.slug===view.plan&&p.status==="Archived"))view.archived=true;
  if(view.invalid||view.plan&&!model.plans.some(p=>p.slug===view.plan)){
    node(parent,"p","This Team view is unavailable. Check the link or choose another initiative.");
    link(parent,"Show all team members","#team");
    return;
  }
  teamUndo(model,node(parent,"div",undefined,"teamUndo"));
  model.list=node(parent,"div");
  model.editor=node(parent,"div");
  model.draw=()=>teamControls(model,units);
  model.list.onkeydown=event=>{
    if(event.key==="Escape"&&view.open&&model.toggles.has(view.open)&&!event.target.matches("input,select")){
      const key=view.open;
      view.open=null;
      model.render();
      model.toggles.get(key)[0].focus();
    }
  };
  model.draw();
}
