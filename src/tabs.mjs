// The packager places these helpers in the editor's module scope.
const coreViews=["overview","team","gantt","list"];
const dormant=tab=>toolTabs.includes(tab.id)&&!enabled(plan,tab.id);
function optionalTabs(){
  const tabs=plan.tabs?.filter(tab=>!dormant(tab))??builtInTabs(plan);
  if(tabs.some(t=>t.id==="library"||t.name?.toLowerCase()==="library"))return tabs;
  return [...tabs,{id:"library",visible:true}];
}
// Personal work layouts never enter an initiative snapshot or its permissions.
const workLayouts={gantt:"Gantt",list:"Task list",board:"Board",calendar:"Calendar"};
const defaultLayouts={show:["gantt","list","board"],first:"overview"};
let layoutPrefs=defaultLayouts,taskLayout="list";
function showSourceColumn(){
  return layoutPrefs.sources?.[plan.type]??(plan.type==="role");
}
const layoutKey="rudi:work-views:v1:"+location.pathname+location.search;
function workViews(){
  if(!previewSession)return layoutPrefs.show;
  return Object.keys(workLayouts).filter(key=>grantedLevel(key)!=="hidden");
}
const layoutTab=layout=>layout==="board"?"list":layout;
const grantKey=key=>["tasks","board"].includes(key)?"list":key;
function managerOrder(){
  const access=previewSession.access;
  const key=layoutKey+":manager:"+JSON.stringify(access.visible);
  const views=access.visible.map(grantKey);
  const initial=[...new Set(views)];
  let order=initial;
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(saved)&&saved.length===initial.length&&initial.every(id=>saved.includes(id)))order=saved;
  }catch{ /* Assigned order is still available. */ }
  return {key,order};
}
function managerTabs(){
  showPanel(plan.name,"Customize tabs","Your assigned views · This browser only",palette[0][0]);
  const {key,order}=managerOrder();
  const {form,finish}=editor();
  const list=add(form,"div","accessGrid");
  function draw(){
    list.replaceChildren();
    order.forEach((id,index)=>{
      const row=add(list,"div","accessRow");
      const title=get(id+"Tab")?.textContent??id;
      add(row,"span","",title);
      for(const [step,name,icon] of [[-1,"up","↑"],[1,"down","↓"]]){
        const move=button(row,"tabMove","Move "+title+" "+name,()=>{
          order.splice(index,1);
          order.splice(index+step,0,id);
          draw();
          list.children[index+step].querySelector("button:enabled")?.focus();
        });
        move.textContent=icon;
        move.disabled=!order[index+step];
      }
    });
  }
  draw();
  finish("Save tabs",()=>{
    localStorage.setItem(key,JSON.stringify(order));
    previewSession.order=order;
    render();
  });
}
function restoreLayouts(){
  if(isManager())previewSession.order=managerOrder().order;
  if(previewSession)return;
  try{
    const saved=JSON.parse(localStorage.getItem(layoutKey));
    if(!Array.isArray(saved?.show)){
      if(location.hash==="#calendar")layoutPrefs={...defaultLayouts,show:Object.keys(workLayouts)};
      return;
    }
    const show=Object.keys(workLayouts).filter(key=>saved.show.includes(key));
    // Older layouts always included Overview and Team and required a work view.
    if(!show.length&&!Array.isArray(saved.slots))return;
    layoutPrefs={show,first:saved.first,hidden:Array.isArray(saved.hidden)?saved.hidden:[],slots:saved.slots};
    const sources=Object.fromEntries(planTypes.filter(type=>typeof saved.sources?.[type]==="boolean").map(type=>[type,saved.sources[type]]));
    if(Object.keys(sources).length)layoutPrefs.sources=sources;
  }catch{ /* A private browser or an old preference can start with the defaults. */ }
  const allowed=viewKeys();
  if(!allowed.includes(layoutTab(layoutPrefs.first))||layoutPrefs.first==="board"&&!workViews().includes("board"))
    layoutPrefs.first=allowed[0];
  taskLayout=layoutPrefs.first==="board"||!workViews().includes("list")?"board":"list";
  if(section==="overview")section=layoutTab(layoutPrefs.first);
}

// Keep the shared sequence authoritative. A null slot takes the next shared
// tab, even if someone else changed the plan since this browser last opened it.
function layoutTabs(){
  const sharedTabs=optionalTabs();
  const shown=workViews().map(layoutTab);
  const core=[...coreViews,"calendar"].filter(key=>tabLevel(key)!=="hidden");
  const prefs=previewSession?{}:layoutPrefs;
  const tabs=core.map(id=>({id,local:true,visible:isScheduleTab(id)?shown.includes(id):!prefs.hidden?.includes(id)}));
  const result=[];
  let cursor=0;
  if(Array.isArray(prefs.slots)){
    for(const id of prefs.slots){
      if(id===null){
        if(cursor<sharedTabs.length)result.push(sharedTabs[cursor++]);
      }else{
        const index=tabs.findIndex(tab=>tab.id===id);
        if(index!==-1)result.push(...tabs.splice(index,1));
      }
    }
  }
  result.push(...tabs,...sharedTabs.slice(cursor));
  // A tool can be disabled or the last visible list removed on another device.
  if(!previewSession&&!result.some(tab=>tab.visible))result.find(tab=>tab.id==="overview").visible=true;
  if(previewSession?.hosted&&document.body.dataset.openFirst){
    const order=previewSession.order??previewSession.access.visible.map(grantKey);
    const rank=id=>order.includes(id)?order.indexOf(id):order.length;
    result.sort((a,b)=>rank(a.id)-rank(b.id));
  }
  return result;
}
function viewKeys(){
  return layoutTabs().filter(tab=>tab.visible&&tabLevel(tab.id)!=="hidden").map(tab=>tab.id);
}
function arrangeTabs(){
  get("listTab").textContent=previewSession&&workViews().includes("board")&&!workViews().includes("list")?"Board":"Tasks";
  const nav=get("workspaceTabs");
  if(!get("calendarTab")&&viewKeys().includes("calendar")){
    const calendar=action(nav,"Calendar",()=>selectSection("calendar"),"");
    calendar.id="calendarTab";
    calendar.setAttribute("aria-controls","chart");
  }
  for(const control of nav.querySelectorAll("[data-custom]"))control.remove();
  for(const tab of layoutTabs()){
    if(!tab.items){
      const control=get(tab.id+"Tab");
      if(control)nav.append(control);
      continue;
    }
    const control=action(nav,tab.name,()=>selectSection(tab.id),"customTab");
    control.id=tab.id+"Tab";
    control.dataset.custom="";
    control.setAttribute("aria-controls","records");
  }
}

function tabTitle(tab){
  if(tab.items)return tab.name.trim()||"New tab";
  return tab.id==="calendar"?"Calendar":get(tab.id+"Tab").textContent;
}
function workViewControls(form,draft){
  const group=add(form,"fieldset","workViews");
  add(group,"legend","","My work views");
  const label=add(group,"label","openingView","Open first");
  const menu=timeSelect(label,"Open first",[]);
  const options=add(group,"div","tabOptions");
  columnHead(options,"tabGrid",[["","Show"],["","Tab name"],["","Order"]]);
  const list=add(options,"div");
  const columns=add(group,"div","workViewChoices taskColumnChoices");
  const sourceLabel=add(columns,"label");
  const sources=add(sourceLabel,"input");
  sources.type="checkbox";
  sources.checked=showSourceColumn();
  add(sourceLabel,"span","","Show Data sources in the task list");
  const modes=new Set(["list","board"].filter(key=>workViews().includes(key)));
  function refresh(first=menu.value){
    menu.replaceChildren();
    for(const tab of draft){
      if(!tab.visible)continue;
      if(tab.id!=="list")add(menu,"option","",tabTitle(tab)).value=tab.id;
      else for(const key of ["list","board"]){
        if(modes.has(key))add(menu,"option","",key==="list"?"Tasks · List":"Tasks · Board").value=key;
      }
    }
    menu.value=first;
    if(menu.selectedIndex<0)menu.selectedIndex=0;
    menu.disabled=!menu.length;
  }
  function save(){
    if(!menu.value)throw Error("Keep at least one tab visible.");
    const visible=id=>draft.some(tab=>tab.id===id&&tab.visible);
    const show=Object.keys(workLayouts).filter(key=>visible(layoutTab(key))&&(layoutTab(key)!=="list"||modes.has(key)));
    const hidden=["overview","team"].filter(id=>!visible(id));
    const slots=draft.map(tab=>tab.local?tab.id:null);
    const next={...layoutPrefs,show,hidden,slots,first:menu.value};
    if(sources.checked!==showSourceColumn())next.sources={...layoutPrefs.sources,[plan.type]:sources.checked};
    if(JSON.stringify(next)===JSON.stringify(layoutPrefs))return;
    try{localStorage.setItem(layoutKey,JSON.stringify(next))}
    catch{notice("Browser storage unavailable. These choices apply until you reload.")}
    if(next.first!==layoutPrefs.first||!visible(section))section=layoutTab(next.first);
    layoutPrefs=next;
    taskLayout=next.first==="board"||!show.includes("list")?"board":"list";
  }
  refresh(layoutPrefs.first);
  return {list,columns,modes,refresh,save};
}

function taskModeChoices(row,tab,check,{modes,refresh}){
  const choices=add(row,"div","workViewChoices taskModes");
  const checks=new Map();
  for(const [key,name] of [["list","List"],["board","Board"]]){
    const label=add(choices,"label");
    const mode=add(label,"input");
    mode.type="checkbox";
    checks.set(key,mode);
    mode.checked=modes.has(key);
    mode.onchange=()=>{
      if(mode.checked)modes.add(key);
      else modes.delete(key);
      check.checked=tab.visible=modes.size>0;
      refresh();
    };
    add(label,"span","",name);
  }
  check.onchange=()=>{
    tab.visible=check.checked;
    for(const [key,mode] of checks){
      mode.checked=tab.visible;
      if(tab.visible)modes.add(key);
      else modes.delete(key);
    }
    refresh();
  };
}
function tabOption(row,tab,controls){
  const check=add(row,"input");
  check.type="checkbox";
  check.checked=tab.visible;
  check.id="show-"+tab.id;
  check.onchange=()=>{tab.visible=check.checked;controls.refresh()};
  const cell=add(row,"div","tabCaption");
  check.setAttribute("aria-label","Show "+tabTitle(tab));
  if(!tab.items){
    add(cell,"label","tabLabel",tabTitle(tab)).htmlFor=check.id;
    if(tab.id==="list")taskModeChoices(cell,tab,check,controls);
  }else{
    const input=add(cell,"input","tabName");
    input.type="text";
    input.setAttribute("aria-label","Tab name");
    input.placeholder="Tab name";
    input.maxLength=32;
    input.required=true;
    input.value=tab.name;
    input.oninput=()=>{
      tab.name=input.value;
      check.setAttribute("aria-label","Show "+tabTitle(tab));
      for(const control of row.querySelectorAll("[data-move]")){
        control.setAttribute("aria-label","Move "+tabTitle(tab)+" "+control.dataset.move);
      }
      controls.refresh();
    };
  }
  add(cell,"small","",tab.local?"This browser":"Shared");
}

function customizeTabs(){
  showPanel(plan.name,"Customize tabs","Open first applies in this browser. Shared changes affect everyone with access.",palette[0][0]);
  const draft=layoutTabs().map(tab=>({...tab}));
  const sharedDraft=()=>draft.filter(tab=>!tab.local);
  const original=JSON.stringify(sharedDraft());
  const {form,finish}=editor();
  const controls=workViewControls(form,draft);
  const {list,columns,modes,refresh}=controls;
  function draw(){
    list.replaceChildren();
    draft.forEach((tab,index)=>{
      const row=add(list,"div","tabOption tabGrid");
      tabOption(row,tab,controls);
      for(const [direction,step,icon] of [["up",-1,"↑"],["down",1,"↓"]]){
        const to=index+step;
        const move=button(row,"tabMove","Move "+tabTitle(tab)+" "+direction,()=>{
          [draft[index],draft[to]]=[draft[to],draft[index]];
          draw();
          const target=list.children[to].querySelector('[data-move="'+direction+'"]');
          (target.disabled?list.children[to].querySelector("input"):target).focus();
        });
        move.dataset.move=direction;
        move.textContent=icon;
        move.disabled=to<0||to>=draft.length;
      }
      if(tab.items?.length===0){
        action(row,"Remove empty tab",()=>{
          draft.splice(index,1);
          draw();
        },"tabRemove");
      }
    });
    refresh();
  }
  draw();
  action(columns,"Gantt only",()=>{
    for(const tab of draft)if(isScheduleTab(tab.id))tab.visible=tab.id==="gantt";
    modes.clear();
    draw();
    refresh("gantt");
  });
  const create=action(columns.parentNode,"Add tab",()=>{
    const pos=draft.findLastIndex(tab=>tab.visible)+1;
    draft.splice(pos,0,{id:"custom-"+crypto.randomUUID(),name:"",visible:true,items:[]});
    draw();
    list.children[pos].querySelector(".tabName").focus();
  },"textAction tabAdd");
  columns.before(create);
  finish("Save tabs",()=>{
    const tabs=sharedDraft();
    const next=JSON.stringify(tabs)!==original&&validatePlan({...plan,tabs:[...tabs,...(plan.tabs??[]).filter(dormant)]});
    controls.save();
    if(next)commit(next);
    else render();
  },"Hiding a tab keeps its contents.");
}

function saveTabItems(tab,items){
  const tabs=plan.tabs.map(current=>current===tab?{...tab,items}:current);
  commit(validatePlan({...plan,tabs}));
}
function editTabItem(tab,index){
  const item=tab.items[index];
  showPanel(tab.name,item?"Edit item":"Add item","",palette[0][0]);
  const {field,finish}=editor();
  const name=field("Item title","text",item?.name??"",{max:120,wide:true,required:true});
  const notes=field("Notes","textarea",item?.notes??"",{max:5000,wide:true});
  const date=plan.type==="role"?field("Item date","date",item?.date??(item?"":chosenWeek||""),{wide:true}):null;
  notes.rows=5;
  finish("Save item",()=>{
    const items=tab.items.slice();
    items[index]={name:name.value,notes:notes.value,done:item?.done??false,...(date?.value?{date:date.value}:{})};
    saveTabItems(tab,items);
  });
  name.focus();
}
function drawTabItems(root,top,tab){
  const writable=tabLevel(tab.id)==="edit";
  if(writable)viewAction(top,"Add item",()=>editTabItem(tab,tab.items.length));
  const visible=item=>!chosenWeek||!item.date||monday(item.date)===chosenWeek;
  const items=tab.items.filter(visible);
  if(!items.length){
    add(root,"p","helper",chosenWeek?"No items this week.":"Add your first item, then select its title to edit the details.");
    return;
  }
  const labels=[["",tab.name==="Decisions"?"Decision":"Item"],["","Status"]];
  if(items.some(item=>item.notes))labels.push(["","Notes"]);
  columnHead(root,"itemGrid",labels);
  tab.items.forEach((item,index)=>{
    if(!visible(item))return;
    const row=add(root,"div","tabItem itemGrid");
    const state=add(row,"label","decisionState");
    const check=add(state,"input");
    add(state,"span","",item.done?"Done":"Open");
    check.type="checkbox";
    check.disabled=!writable;
    check.checked=item.done;
    check.setAttribute("aria-label","Complete "+item.name);
    check.onchange=()=>{
      const items=tab.items.slice();
      items[index]={...item,done:check.checked};
      saveTabItems(tab,items);
    };
    const open=button(row,"workLink","Edit "+item.name,()=>editTabItem(tab,index));
    open.disabled=!writable;
    add(open,"b","",item.name);
    if(!item.notes)return;
    const note=add(row,"small","itemNotes",item.notes);
    note.id="note-"+index;
    note.hidden=true;
    const toggle=button(row,"noteToggle","Notes for "+item.name,()=>{
      note.hidden=!note.hidden;
      toggle.setAttribute("aria-expanded",String(!note.hidden));
    });
    toggle.title="Show or hide notes";
    toggle.setAttribute("aria-controls",note.id);
    toggle.setAttribute("aria-expanded","false");
  });
}
