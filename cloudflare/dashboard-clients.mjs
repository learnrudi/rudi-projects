// Bundled only into the workspace. The server omits client data for other accounts.
const clientHash=id=>"#clients"+(id?"/"+id:"");
const clientRef=group=>group?{clientId:group.id,clientRevision:group.revision}:{};
const filingLabel=p=>p.name+" · "+(p.type==="role"?"operation":p.type)+(p.planId?" #"+p.planId:"")+(p.original?" · Private pilot":"");
const byName=(a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:"base"});

function clientPicker(parent,clients,selected=""){
  const label=node(parent,"label","Client","clientField");
  const select=node(label,"select");
  select.setAttribute("aria-label","Client");
  select.add(new Option("Unassigned",""));
  for(const c of clients)select.add(new Option(c.name,c.id));
  select.value=selected??"";
  return {select,current:()=>clients.find(c=>c.id===select.value)};
}

function clientDialog(title,description,submit,setup){
  const dialog=node(document.body,"dialog",undefined,"clientDialog");
  const form=node(dialog,"form");
  node(form,"h2",title).id="clientTitle";
  dialog.setAttribute("aria-labelledby","clientTitle");
  node(form,"p",description);
  function field(label,type,value=""){
    const box=node(form,"label",label,"clientField");
    const input=node(box,type==="select"?"select":"input");
    if(type!=="select")input.type=type;
    input.setAttribute("aria-label",label);
    input.required=true;
    if(type==="text")input.maxLength=90;
    input.value=value;
    return input;
  }
  const run=setup(form,field);
  const error=node(form,"div",undefined,"clientError");
  error.setAttribute("role","alert");
  const controls=node(form,"div",undefined,"clientActions");
  const cancel=button(controls,"Cancel",()=>dialog.close());
  const save=node(controls,"button",submit,"primary");
  save.type="submit";
  form.onsubmit=async e=>{
    e.preventDefault();
    if(save.disabled)return;
    error.textContent="";
    cancel.disabled=save.disabled=true;
    try{
      const after=await run();
      dialog.close();
      await after();
    }catch(e){
      if(dialog.open)error.textContent=e.message;
      else message("Change saved. Reload to see the latest list.",true);
    }finally{cancel.disabled=save.disabled=false}
  };
  dialog.oncancel=e=>{if(save.disabled)e.preventDefault()};
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
}

function editClient(refresh,group){
  const title=group?"Rename client":"New client";
  clientDialog(title,"Only you see this name. Each plan keeps its own team and permissions.",
    group?"Save name":"Create client",(_,field)=>{
      const input=field("Client name","text",group?.name);
      return async()=>{
        const {id}=await request(group?"renameClient":"createClient",{name:input.value,...clientRef(group)});
        return ()=>refresh(id,group?"Client renamed.":"Client created.");
      };
    });
}

function newClientProject(refresh,group){
  clientDialog("New project","Create a RUDI project labeled "+group.name+". Invite people after it’s saved.",
    "Create project",(_,field)=>{
      const requestId=crypto.randomUUID();
      const now=new Date();
      const name=field("Project name","text");
      const month=field("Start month","month",now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0"));
      month.min="1900-01";month.max="2099-12";
      return async()=>{
        const created=await request("clientProject",{...clientRef(group),requestId,name:name.value,month:month.value});
        return ()=>refresh(group.id,created.changed?"Existing project found.":"Project created.",created.slug);
      };
    });
}

function fileExisting(refresh,group,unassigned){
  clientDialog("Add existing plan","Assign an unassigned plan to "+group.name+". Its access and links stay the same.",
    "Add plan",(_,field)=>{
      const select=field("Plan","select");
      select.add(new Option("Choose a plan",""));
      for(const p of [...unassigned].sort(byName))select.add(new Option(filingLabel(p),p.slug));
      return async()=>{
        const p=unassigned.find(p=>p.slug===select.value);
        await request("filePlan",{slug:p.slug,filingRevision:p.filingRevision??0,...clientRef(group)});
        return ()=>refresh(group.id,"Plan added.",p.slug);
      };
    });
}

function movePlan(refresh,p,clients){
  clientDialog(p.clientId?"Move plan":"Assign client",filingLabel(p)+". Current members and shared links keep their access.",
    "Save placement",form=>{
      const picker=clientPicker(form,clients,p.clientId);
      if(p.clientId)picker.select.selectedOptions[0].disabled=true;
      else picker.select.required=true;
      return async()=>{
        const target=picker.current();
        if(target?.id===(p.clientId??undefined))throw Error("Choose another client or Unassigned.");
        await request("filePlan",{slug:p.slug,filingRevision:p.filingRevision??0,
          ...(target?clientRef(target):{clientId:null})});
        return ()=>refresh(target?.id??"unassigned","Placement saved.",p.slug);
      };
    });
}

function clientIndex(top,clients,groups,refresh){
  const controls=node(top,"div",undefined,"clientActions");
  button(controls,"New client",()=>editClient(refresh));
  button(controls,"Onboard customer",onboardCustomer,"primary");
  const tools=node(root,"div",undefined,"clientTools");
  node(tools,"p","These labels group RUDI’s own plans. Open a client’s workspace to see their initiatives.");
  const search=node(tools,"input");
  search.type="search";
  search.placeholder="Search clients or plans";
  search.setAttribute("aria-label",search.placeholder);
  const list=node(root,"div",undefined,"clientList");
  function entry(id,name,plans){
    const row=link(list,"",clientHash(id),"clientEntry");
    const label=node(row,"div");
    node(label,"strong",name);
    const samples=plans.slice(0,3).map(p=>p.name);
    const rest=plans.length-samples.length;
    node(label,"div",samples.join(" · ")+(rest?" +"+rest:"")||"No plans yet","clientSub");
    node(row,"span",countLabel(plans.length,"plan"),"clientNumber");
    node(row,"span","→","arrow").setAttribute("aria-hidden","true");
  }
  function draw(){
    list.replaceChildren();
    const term=search.value.trim().toLowerCase();
    const matches=p=>p.name.toLowerCase().includes(term);
    for(const group of [...clients,{name:"Unassigned",id:"unassigned"}]){
      const plans=groups.get(group.id)??[];
      if(!matches(group)&&!plans.some(matches))continue;
      if(group.id==="unassigned"&&!plans.length)continue;
      entry(group.id,group.name,term?[...plans].sort((a,b)=>Number(matches(b))-Number(matches(a))):plans);
    }
    if(!list.childElementCount)node(list,"p",term?"No matching clients or plans.":"Create a client to start your first project.");
  }
  search.oninput=draw;
  draw();
}

function clientWork(top,group,plans,clients,unassigned,refresh,highlight){
  const controls=node(top,"div",undefined,"clientActions");
  if(group){
    button(controls,"Rename",()=>editClient(refresh,group));
    if(!plans.length)button(controls,"Remove",()=>{
      if(confirm("Remove the empty client “"+group.name+"”?"))
        return request("removeClient",clientRef(group)).then(()=>refresh("","Empty client removed."));
    });
    if(unassigned.length)button(controls,"Add existing",()=>fileExisting(refresh,group,unassigned));
    button(controls,"New project",()=>newClientProject(refresh,group),"primary");
  }else button(controls,"New client",()=>editClient(refresh),"primary");
  if(!plans.length){
    const help=unassigned.length?"Start a new project or choose Add existing to assign a plan.":"Start a new project for this client.";
    node(root,"p",group?help:"All your plans are assigned.","clientEmpty");
    return;
  }
  planSummary(root,plans);
  const tools=node(root,"div",undefined,"clientTools");
  node(tools,"h2","Plans");
  const search=node(tools,"input");
  search.type="search";search.placeholder="Search plans";
  search.setAttribute("aria-label","Search client plans");
  const list=node(root,"div",undefined,"clientList");
  search.oninput=()=>{
    list.replaceChildren();
    const term=search.value.toLowerCase().trim();
    for(const p of plans){
      if(!p.name.toLowerCase().includes(term))continue;
      const row=node(list,"div",undefined,"clientEntry clientWork"+(p.slug===highlight?" justFiled":""));
      const open=link(row,"",planHref(p));
      node(open,"strong",p.name);
      const status=[(p.type==="role"?"Operation":p.type[0].toUpperCase()+p.type.slice(1))+(p.planId?" #"+p.planId:""),p.total?p.done+" / "+p.total+" tasks done":"No tasks",
        "Updated "+updatedLabel(p.edited_at)];
      node(open,"div",status.join(" · "),"clientSub");
      const actions=node(row,"div",undefined,"clientActions");
      if(p.original)node(actions,"span","Private pilot","clientSub");
      else link(actions,"Invite team",home+"/members/"+p.slug);
      if(clients.length)button(actions,p.clientId?"Move":"Assign",()=>movePlan(refresh,p,clients));
      link(actions,"Open →",planHref(p));
    }
    if(!list.childElementCount)node(list,"p","No matching plans.");
  };
  search.oninput();
  if(highlight)list.querySelector(".justFiled a")?.focus();
}

function showClients(plans,clients,id,refresh,highlight){
  const groups=new Map();
  for(const p of plans){
    if(p.role!=="owner")continue;
    const key=p.clientId??"unassigned";
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(p);
  }
  const group=clients.find(c=>c.id===id);
  const detail=group||id==="unassigned";
  if(detail)link(root,"← All clients","#clients","backClients");
  const top=node(root,"div",undefined,"pageHeading clientTop");
  const title=detail?group?.name??"Unassigned":"Clients";
  node(top,"h1",title,detail?"":"tabTitle");
  document.title=title+" · RUDI Workspace";
  if(!detail)return clientIndex(top,clients,groups,refresh);
  clientWork(top,group,groups.get(id)??[],clients,groups.get("unassigned")??[],refresh,highlight);
}
