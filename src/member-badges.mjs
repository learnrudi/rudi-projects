// Profile labels describe an assignment. They never query or authorize a provider.
const assignmentFields={
  skills:["Skills","skill",["RUDI Router","Research","Inbox triage","Order lookup","Draft replies","Data analysis","Follow-up","Scheduling","Quality review","Summarization"]],
  connectors:["Connectors","connector",["Gmail","Salesforce","Outlook","Google Drive","Google Calendar","Slack","HubSpot","Notion","GitHub","Supabase"]],
  context:["Data context","context",[]],
  sources:["Data sources","source",["Shared inbox","Order log","Routing guide","CRM contacts","Project library","Google Sheets","Supabase","PostgreSQL","Knowledge base"]]
};
function assignmentLabels(value){
  // Keep old sentences, comma-separated notes and skill identifiers intact.
  return value?value.split(" · ").filter(Boolean):[];
}
function assignmentMark(el,key,name){
  const paths={
    skills:"M8 2 9.6 6.4 14 8l-4.4 1.6L8 14l-1.6-4.4L2 8l4.4-1.6Z",
    connectors:"M6 9.9 4.9 11a2.1 2.1 0 0 1-3-3l3-3a2.1 2.1 0 0 1 3 0M10 6.1l1.1-1.1a2.1 2.1 0 0 1 3 3l-3 3a2.1 2.1 0 0 1-3 0M5.8 10.2l4.4-4.4",
    context:"M2.5 4a5.5 2 0 1 0 11 0 5.5 2 0 1 0-11 0v8a5.5 2 0 0 0 11 0V4M2.5 8a5.5 2 0 0 0 11 0"
  };
  if(key==="sources")key="context";
  el.dataset.kind=key;
  el.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
  add(el,"span","",name);
}
function assignmentDisplay(cell,key,value){
  if(!value){cell.textContent="Not specified";return}
  cell.className="assignmentList";
  for(const name of assignmentLabels(value))assignmentMark(add(cell,"span","assignmentBadge"),key,name);
}

function assignmentPicker(form,key,original){
  const [label,kind,defaults]=assignmentFields[key];
  const names=assignmentLabels(original);
  const area=add(form,"div","editField wide badgeField");
  area.setAttribute("role","group");
  area.setAttribute("aria-label",label);
  const head=add(area,"div","assignmentHead");
  add(head,"span","",label);
  const toggle=action(head,"+ Add "+kind,()=>expand(options.hidden),"assignmentToggle");
  const list=add(area,"div","assignmentList");
  const options=add(area,"div","assignmentOptions");
  options.id="assignment-"+key;
  toggle.setAttribute("aria-controls",options.id);
  toggle.setAttribute("aria-label","Add "+kind);
  const input=add(options,"input");
  input.placeholder="Search or add a "+kind;
  input.setAttribute("aria-label",input.placeholder);
  input.autocomplete="off";
  const choices=add(options,"div","assignmentList");
  const edit=action(options,"Edit as text",()=>{
    const show=raw.hidden;
    edit.textContent=show?"Use badges":"Edit as text";
    edit.setAttribute("aria-label",edit.textContent);
    raw.hidden=!show;
    input.hidden=show;
    choices.hidden=show;
    if(show){note.textContent="Separate labels with · and a space on each side.";raw.value=changed?names.join(" · "):original;raw.focus()}
    else {suggest();input.focus()}
  },"assignmentToggle");
  const raw=add(options,"textarea");
  raw.hidden=true;
  raw.maxLength=600;
  raw.setAttribute("aria-label",label+" as text");
  raw.oninput=()=>{
    changed=true;
    names.splice(0,names.length,...assignmentLabels(raw.value.replace(/[\r\n]+/g," ").trim()));
    render();
  };
  const note=add(options,"small");
  note.setAttribute("role","status");
  const context=key==="context"?assignmentLabels(plan.connections?.sources):[];
  const known=key==="skills"?plan.team.flatMap(m=>assignmentLabels(m.skills)).filter(s=>s.length<=60):[];
  const catalog=[...new Set([...context,...defaults,...known])];
  if(key==="context")input.placeholder=context.length?"Choose a source or add context":"Add context for this teammate";
  const lower=s=>s.toLowerCase();
  let changed=false;
  function expand(open){
    options.hidden=!open;
    toggle.setAttribute("aria-expanded",String(open));
    toggle.textContent=open?"Done":"+ Add "+kind;
    toggle.setAttribute("aria-label",open?"Done adding "+label.toLowerCase():"Add "+kind);
    if(open){suggest();(raw.hidden?input:raw).focus()}
    else {input.value="";toggle.focus()}
  }
  function render(){
    list.replaceChildren();
    names.forEach((name,i)=>{
      const chip=button(list,"assignmentBadge","Remove "+name,()=>{
        changed=true;
        names.splice(i,1);
        if(!raw.hidden)raw.value=names.join(" · ");
        render();
        if(!options.hidden)suggest();
        (list.children[i]||list.lastChild||toggle).focus();
      });
      assignmentMark(chip,key,name);
    });
  }
  function choose(name){
    if([...names,name].join(" · ").length>600){
      note.textContent=label+" can use up to 600 characters. Shorten a label or remove one first.";
      input.focus();
      return;
    }
    changed=true;
    names.push(name);
    input.value="";
    render();
    suggest();
    note.textContent=name+" added";
    input.focus();
  }
  function suggest(){
    choices.replaceChildren();
    const query=input.value.trim();
    const selected=new Set(names.map(lower));
    const items=catalog.filter(name=>!selected.has(lower(name))&&lower(name).includes(lower(query)));
    note.textContent="";
    if(!raw.hidden)return;
    if(query.includes(" · ")){note.textContent="Add one label at a time.";return}
    if(query&&selected.has(lower(query)))note.textContent="Already selected";
    for(const item of items.slice(0,12))action(choices,item,()=>choose(item),"assignmentChoice");
    if(query&&!selected.has(lower(query))&&!items.some(item=>lower(item)===lower(query)))
      action(choices,"+ "+query,()=>choose(query),"assignmentChoice");
  }
  options.hidden=true;
  toggle.setAttribute("aria-expanded","false");
  input.oninput=suggest;
  options.onkeydown=event=>{
    if(event.key==="Escape"){event.preventDefault();event.stopPropagation();expand(false)}
    if(event.target===input&&event.key==="Enter"){event.preventDefault();choices.firstChild?.click()}
  };
  render();
  return {get value(){return changed?names.join(" · "):original}};
}

// Only the initiative owner can open these settings. Legacy profile notes remain
// attached to the original profile until the owner explicitly describes a source.
function connectionSettings(){
  if(previewSession)return;
  showPanel(overviewType()+" settings","Connectors and data sources",
    "Describe what "+plan.name+" uses. Labels don’t sign in, connect accounts or grant access.",palette[0][0]);
  const {form,finish}=editor();
  const connectors=assignmentPicker(form,"connectors",plan.connections?.connectors??"");
  const sources=assignmentPicker(form,"sources",plan.connections?.sources??"");
  const legacy=plan.team.filter(person=>person.type==="agent"&&person.connectors);
  if(legacy.length){
    const notes=add(form,"details","editField wide legacyConnections");
    add(notes,"summary","","Earlier teammate notes");
    for(const person of legacy)add(notes,"p","",person.name+" · "+person.connectors);
  }
  finish("Save connections",()=>commit(validatePlan({...plan,connections:{connectors:connectors.value,sources:sources.value}})),
    "Use labels only. Never enter credentials. Choose these labels on tasks and in teammate profiles.");
}
function connectionSummary(parent){
  const group=add(parent,"section","connectionSummary");
  const head=add(group,"div","assignmentHead");
  add(head,"h3","","Connectors and data sources");
  action(head,plan.connections?"Edit":"Set up",connectionSettings).setAttribute("aria-label","Manage connectors and data sources");
  if(!plan.connections){add(group,"p","helper","Add the services and data sources this initiative uses.");return}
  for(const key of ["connectors","sources"]){
    const cell=add(group,"div");
    cell.setAttribute("aria-label",assignmentFields[key][0]);
    assignmentDisplay(cell,key,plan.connections[key]);
  }
}

// A selected label is part of the task. The rest of Settings stays private.
// Keep Library names out of task text so a hidden tab cannot disclose them.
const sourceKeys=["connectors","sources"];
function taskSourceNames(task){
  const names=sourceKeys.flatMap(key=>assignmentLabels(task.sourceLabels?.[key]));
  if(task.sources)names.push(task.sources);
  return names;
}
function sourceDocumentNames(){
  const names=new Map();
  if(!taskDocumentsVisible())return names;
  const library=scopedPlan.library;
  const titles=new Map(library?.items.map(doc=>[doc.id,doc.title]));
  for(const {taskId,documentId,source} of library?.taskLinks??[]){
    if(!source||!titles.has(documentId))continue;
    if(!names.has(taskId))names.set(taskId,[]);
    names.get(taskId).push(titles.get(documentId));
  }
  return names;
}

function taskSources(area,task,documents,editing){
  let labels=task.sourceLabels,legacy=task.sources;
  const owner=!previewSession;
  const editable=editing&&(owner||documents?.writable);
  const header=add(area,"div","taskDocHeading");
  const title=add(header,"strong");
  const choose=editable?action(header,"Choose",open,"taskDocAdd"):null;
  if(choose)choose.setAttribute("aria-haspopup","dialog");
  const list=add(area,"div","assignmentList");
  function render(){
    list.replaceChildren();
    for(const key of sourceKeys)for(const name of assignmentLabels(labels?.[key])){
      const badge=add(list,"span","assignmentBadge");
      assignmentMark(badge,key,name);
      badge.title=assignmentFields[key][0];
    }
    if(legacy)add(list,"span","assignmentBadge",legacy);
    if(documents)for(const doc of documents.items()){
      if(!documents.sources.has(doc.id))continue;
      const badge=add(list,"span","assignmentBadge sourceFile");
      controlIcon(badge,"paperclip");
      add(badge,"span","",doc.title);
      badge.title="Library";
    }
    const count=list.childElementCount;
    area.hidden=!count&&!editable;
    title.textContent="Data sources"+(count?" ("+count+")":"");
    if(choose){
      choose.textContent=count?"Edit":"+ Add";
      choose.setAttribute("aria-label",count?"Edit data sources":"Add data sources");
    }
  }
  function open(){
    const before=plan;
    const picker=documentPicker("Data sources");
    const {body}=picker;
    const initial=new Set(),rows=[];
    let entry;
    if(owner){
      for(const key of sourceKeys){
        const settings=new Set(assignmentLabels(plan.connections?.[key]));
        const saved=assignmentLabels(labels?.[key]);
        for(const name of new Set([...settings,...saved])){
          const id=key+":"+name;
          if(saved.includes(name))initial.add(id);
          rows.push({id,key,name,group:assignmentFields[key][0],detail:settings.has(name)?"":"No longer in Settings"});
        }
      }
      if(task.sources){
        if(legacy)initial.add("legacy");
        entry=add(body,"input","taskDocSearch existingSource");
        entry.value=legacy??task.sources;
        rows.unshift({id:"legacy",name:"Keep existing text",extra:task.sources,group:"Earlier source",field:entry});
        entry.maxLength=600;
        entry.setAttribute("aria-label","Existing source text");
      }
      add(body,"p","taskDocHint",plan.connections?
        "Selected labels are visible on this task. They don’t grant account access.":
        "Add connectors and data sources in Settings to choose them here.");
    }
    if(documents?.writable){
      for(const doc of documents.items()){
        const id="doc:"+doc.id;
        if(documents.sources.has(doc.id))initial.add(id);
        rows.push({id,name:doc.title,documentId:doc.id,group:"Library",
          detail:[documentKind(doc),doc.folder||doc.section,doc.filename||doc.url].filter(Boolean).join(" · ")});
      }
      if(documents.items().length)add(body,"p","taskDocHint","Library sources link to this task. Clearing a source keeps the attachment.");
    }
    chooseLinks(picker,{rows,initial,clearable:true,placeholder:"Search sources",saveLabel:"Apply",
      empty:{noMatches:"No matching sources.",none:"No sources available for this task."},
      onChange:entry?(selected,confirm,update,hint)=>{
        entry.hidden=!selected.has("legacy");
        entry.oninput=update;
        hint.textContent=selected.size+" selected";
        if(!entry.hidden&&!entry.value.trim()){
          confirm.disabled=true;
          hint.textContent="Enter a source or uncheck Keep existing text.";
        }else if(!entry.hidden&&entry.value.trim()!==legacy)confirm.disabled=false;
      }:undefined,
      save(selected){
        if(before!==plan||!area.isConnected)throw Error("This task changed. Reopen it to choose sources.");
        const chosen=rows.filter(row=>selected.has(row.id));
        const next={};
        if(owner)for(const key of sourceKeys){
          const text=chosen.filter(row=>row.key===key).map(row=>row.name).join(" · ");
          if(text.length>600)throw Error("Choose fewer "+assignmentFields[key][0].toLowerCase()+".");
          if(text)next[key]=text;
        }
        if(documents?.writable)documents.setSources(chosen.filter(row=>row.documentId).map(row=>row.documentId));
        if(owner){
          labels=Object.keys(next).length?next:undefined;
          legacy=selected.has("legacy")?entry.value.trim():undefined;
        }
        render();
        area.dispatchEvent(new Event("input",{bubbles:true}));
      }
    });
  }
  area.closest("form")?.addEventListener("documentschanged",render);
  render();
  return {value:()=>({sourceLabels:labels,...(task.sources?{sources:legacy}:{})})};
}
