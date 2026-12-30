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
function restoreLayouts(){
  if(previewSession)return;
  try{
    const saved=JSON.parse(localStorage.getItem(layoutKey));
    // An explicit Calendar link can open a temporary view. Saved choices take precedence.
    if(!Array.isArray(saved?.show)){
      if(location.hash==="#calendar")layoutPrefs={...defaultLayouts,show:Object.keys(workLayouts)};
      return;
    }
    const show=Object.keys(workLayouts).filter(key=>saved.show.includes(key));
    if(show.length)layoutPrefs={show,first:show.includes(saved.first)?saved.first:"overview"};
    const sources=Object.fromEntries(planTypes.filter(type=>typeof saved.sources?.[type]==="boolean").map(type=>[type,saved.sources[type]]));
    if(Object.keys(sources).length)layoutPrefs.sources=sources;
  }catch{ /* A private browser or an old preference can start with the defaults. */ }
  taskLayout=layoutPrefs.first==="board"||!workViews().includes("list")?"board":"list";
  if(section==="overview")section=layoutTab(layoutPrefs.first);
}
function workViewControls(form){
  const group=add(form,"fieldset","workViews");
  add(group,"legend","","My work views");
  add(group,"p","","For this initiative in this browser. List and Board appear under Tasks.");
  const row=add(group,"div","workViewChoices");
  const checks=new Map();
  const columns=add(group,"div","workViewChoices taskColumnChoices");
  const sourceLabel=add(columns,"label");
  const sources=add(sourceLabel,"input");
  sources.type="checkbox";
  sources.checked=showSourceColumn();
  add(sourceLabel,"span","","Show Data sources in the task list");
  const label=add(group,"label","openingView","Open first");
  const menu=timeSelect(label,"Open first",Object.entries({overview:"Overview",...workLayouts}));
  const selected=()=>[...checks].filter(([,check])=>check.checked).map(([key])=>key);
  function refresh(){
    const show=selected();
    for(const option of menu.options)option.disabled=option.value!=="overview"&&!show.includes(option.value);
    if(menu.selectedOptions[0]?.disabled)menu.value=show[0]??"overview";
  }
  for(const [key,name] of Object.entries(workLayouts)){
    const label=add(row,"label");
    const check=add(label,"input");
    check.type="checkbox";
    check.checked=layoutPrefs.show.includes(key);
    check.onchange=refresh;
    add(label,"span","",name);
    checks.set(key,check);
  }
  action(row,"Gantt only",()=>{
    for(const [key,check] of checks)check.checked=key==="gantt";
    menu.value="gantt";
    refresh();
  });
  menu.value=layoutPrefs.first;
  refresh();
  return ()=>{
    const show=selected();
    if(!show.length)throw Error("Choose at least one work view.");
    const next={...layoutPrefs,show,first:menu.value};
    if(sources.checked!==showSourceColumn())next.sources={...layoutPrefs.sources,[plan.type]:sources.checked};
    if(JSON.stringify(next)===JSON.stringify(layoutPrefs))return false;
    try{localStorage.setItem(layoutKey,JSON.stringify(next))}
    catch{notice("Browser storage unavailable. These choices apply until you reload.")}
    layoutPrefs=next;
    taskLayout=next.first==="board"||!show.includes("list")?"board":"list";
    if(next.first!=="overview"||!viewKeys().includes(section))section=layoutTab(next.first);
    return true;
  };
}

function viewKeys(){
  const shown=workViews().map(layoutTab);
  const core=[...coreViews,"calendar"].filter(key=>!isScheduleTab(key)||shown.includes(key));
  return [...core,...optionalTabs().filter(tab=>tab.visible).map(tab=>tab.id)].filter(key=>key==="list"?shown.includes("list"):tabLevel(key)!=="hidden");
}
function arrangeTabs(){
  get("listTab").textContent=workViews().includes("board")&&!workViews().includes("list")?"Board":"Tasks";
  const nav=get("workspaceTabs");
  if(!get("calendarTab")&&viewKeys().includes("calendar")){
    const calendar=action(nav,"Calendar",()=>selectSection("calendar"),"");
    calendar.id="calendarTab";
    calendar.setAttribute("aria-controls","chart");
    get("listTab").after(calendar);
  }
  for(const control of nav.querySelectorAll("[data-custom]"))control.remove();
  for(const tab of optionalTabs()){
    if(!tab.items){
      nav.append(get(tab.id+"Tab"));
      continue;
    }
    const control=action(nav,tab.name,()=>selectSection(tab.id),"customTab");
    control.id=tab.id+"Tab";
    control.dataset.custom="";
    control.setAttribute("aria-controls","records");
  }
}

function tabOption(row,tab){
  const check=add(row,"input");
  check.type="checkbox";
  check.checked=tab.visible;
  check.onchange=()=>{tab.visible=check.checked};
  if(!tab.items){
    const label=get(tab.id+"Tab").textContent;
    check.setAttribute("aria-label","Show "+label);
    const text=add(row,"label","tabLabel",label);
    text.htmlFor=check.id="show-"+tab.id;
    return;
  }
  const input=add(row,"input","tabName");
  input.type="text";
  input.setAttribute("aria-label","Tab name");
  input.placeholder="Tab name";
  input.maxLength=32;
  input.required=true;
  input.value=tab.name;
  input.oninput=()=>{
    tab.name=input.value;
    check.setAttribute("aria-label","Show "+(tab.name||"new tab"));
    for(const control of row.querySelectorAll("[data-move]")){
      control.setAttribute("aria-label","Move "+tab.name+" "+control.dataset.move);
    }
  };
  input.oninput();
}

function customizeTabs(){
  showPanel(plan.name,"Customize tabs","Overview and Team stay available.",palette[0][0]);
  const draft=optionalTabs().map(tab=>({...tab}));
  const {form,finish}=editor();
  const saveViews=workViewControls(form);
  const original=JSON.stringify(draft);
  const options=add(form,"div","tabOptions");
  add(options,"h3","","Shared tabs");
  columnHead(options,"tabGrid",[["","Show"],["","Tab name"],["","Order"]]);
  const list=add(options,"div");
  function draw(){
    list.replaceChildren();
    draft.forEach((tab,index)=>{
      const row=add(list,"div","tabOption tabGrid");
      tabOption(row,tab);
      const name=tab.name??get(tab.id+"Tab").textContent;
      for(const [direction,step,icon] of [["up",-1,"↑"],["down",1,"↓"]]){
        const to=index+step;
        const move=button(row,"tabMove","Move "+name+" "+direction,()=>{
          [draft[index],draft[to]]=[draft[to],draft[index]];
          draw();
          list.children[to].querySelector("input").focus();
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
  }
  draw();
  action(form,"Add tab",()=>{
    const pos=draft.findLastIndex(tab=>tab.visible)+1;
    draft.splice(pos,0,{id:"custom-"+crypto.randomUUID(),name:"",visible:true,items:[]});
    draw();
    list.children[pos].querySelector(".tabName").focus();
  },"textAction tabAdd");
  finish("Save tabs",()=>{
    const next=JSON.stringify(draft)!==original&&validatePlan({...plan,tabs:[...draft,...(plan.tabs??[]).filter(dormant)]});
    const changed=saveViews();
    if(next)commit(next);
    else if(changed)render();
  },"Hiding a shared tab keeps its records. Shared changes apply to this "+initiativeName(plan.type)+".");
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
