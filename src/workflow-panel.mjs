// Workflow runs span weeks. The owner reads them on demand, outside the schedule.
function workflowOverview(page){
  if(previewSession||permissionPreview||cloudflareProject&&(!onlinePlan||document.body.dataset.projectRole!=="owner"))return;
  const band=add(page,"section","flowBand");
  const caption=add(band,"div");
  add(caption,"h3","","Workflows");
  add(caption,"span","","Reuse a process for each new request.");
  action(band,"View runs",()=>flowIndex(true),"secondary");
  action(band,"Manage workflows",()=>flowIndex(false),"primary");
}

function flowWindow(title,sub){
  showPanel(plan.name,title,sub,palette[0][0]);
  const root=add(content,"div","flowPanel");
  const info=add(root,"div","flowError");
  info.setAttribute("role","alert");
  return root;
}

async function flowCall(name,args={},write=false){
  if(!cloudflareProject){
    const {next,...data}=localFlows(plan,name,args,true);
    if(next)commit(validatePlan(next),false,true);
    return data;
  }
  await pending;
  if(failed)throw Error("Reload the Operation to check your latest saved changes.");
  const body=JSON.stringify({name,args:write?{...args,revision}:args});
  const res=await fetch(location.pathname+"/workflows",{...sameOriginPost,
    headers:{"Content-Type":"application/json"},body});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Error(data?.error||"Workflows unavailable. Check access and reload.");
  if(data.revision!==revision)throw Error("This Operation changed. Reload before continuing.");
  return data;
}

async function flowWait(root,fn){
  if(root.inert)return;
  root.inert=true;
  const message=root.querySelector(".flowError");
  message.textContent="Working…";
  try{await fn();message.textContent=""}
  catch(error){message.textContent=error.message;message.scrollIntoView({block:"nearest"})}
  finally{root.inert=false}
}
function flowField(parent,title,value="",type="text",optional=false){
  const label=add(parent,"label","flowField");
  add(label,"span","",title);
  const field=add(label,type==="text"?"input":type);
  field.setAttribute("aria-label",title);
  field.required=!optional;
  field.value=value;
  return field;
}
function flowNav(parent,label,fn){
  return action(parent,label,fn,"overviewLink");
}
function flowIndex(runs,offset=0){
  const root=flowWindow(runs?"Runs":"Workflows",runs?"Each request keeps its own progress, results and history.":"Choose a process, then provide a new input.");
  const bar=add(root,"div","flowBar");
  flowNav(bar,runs?"View workflows":"View runs",()=>flowIndex(!runs));
  if(!runs)action(bar,"New workflow",()=>flowEditor(),"primary");
  const manager=flowManager(plan.team);
  if(!manager)add(root,"p","flowNotice","In Team, assign a human supervisor to one Operations Manager before starting a run.");
  flowWait(root,async()=>{
    const {items,total}=await flowCall(runs?"runs_list":"workflows_list",{offset});
    if(!items.length)add(root,"p","flowEmpty",runs?"No runs yet. Start a workflow to see progress here.":"Create your first workflow to define its input, steps and reviewers.");
    for(const item of items)flowCard(root,item,runs);
    const pager=add(root,"div","flowBar");
    if(offset)flowNav(pager,"Previous",()=>flowIndex(runs,offset-20));
    if(offset+items.length<total)flowNav(pager,"Next",()=>flowIndex(runs,offset+20));
  });
}
function flowCard(root,item,runs){
  const card=add(root,"section","flowCard");
  const head=add(card,"div","flowBar");
  add(head,"strong","",runs?item.input:item.name);
  add(head,"small","flowBadge",runs?item.status:"Version "+item.version);
  add(card,"p","",runs?item.name+" · "+item.done+" of "+item.total+" steps complete":item.trigger+" · "+item.steps.length+" steps");
  const bar=add(card,"div","flowBar");
  if(runs){
    add(bar,"small","",new Date(item.updatedAt).toLocaleString());
    flowNav(bar,"View run",()=>flowDetail(item.id));
    return;
  }
  flowNav(bar,"Edit workflow",()=>flowEditor(item));
  const start=action(bar,"Start run",()=>flowStartForm(item),"primary");
  start.disabled=!!item.gaps.length;
  for(const gap of item.gaps)add(card,"p","flowNotice",gap);
}
function flowStartForm(item){
  const root=flowWindow(item.name,item.trigger);
  flowNav(root,"All workflows",()=>flowIndex(false));
  const form=add(root,"form","flowCard");
  const input=flowField(form,item.inputLabel,"","textarea");
  add(form,"p","","This creates a run. A connected assistant or person performs the steps.");
  add(form,"button","primary","Start run").type="submit";
  const requestId=crypto.randomUUID();
  form.onsubmit=e=>{
    e.preventDefault();
    flowWait(root,async()=>{
      const data=await flowCall("runs_start",{workflowId:item.id,version:item.version,input:input.value,requestId},true);
      if(root.isConnected)flowDetail(data.recordId??data.run.id);
    });
  };
  input.focus();
}

function flowStepEditor(parent,step,previous){
  const box=add(parent,"fieldset","flowCard");
  add(box,"legend","","Step "+(previous.length+1));
  const key=step.key??crypto.randomUUID();
  const name=flowField(box,"Step name",step.name);
  const split=add(box,"div","flowPair");
  const owner=flowField(split,"Assigned to","","select");
  add(owner,"option","","Select teammate").value="";
  for(const person of plan.team)add(owner,"option","",person.name).value=person.name;
  if(step.assignee&&!plan.team.some(m=>m.name===step.assignee))add(owner,"option","",step.assignee+" (missing)").value=step.assignee;
  owner.value=step.assignee??"";
  const kind=flowField(split,"Type","","select");
  for(const [value,label] of [["work","Work"],["decision","Human decision"]])
    add(kind,"option","",label).value=value;
  kind.value=step.kind??"work";
  const instruction=flowField(box,"Instructions",step.instruction,"textarea");
  const output=flowField(box,"Expected result",step.output);
  const details=add(box,"details");
  add(details,"summary","","Skills and tools");
  details.open=!!(step.skill||step.connector);
  const skill=flowField(details,"Required skill",step.skill,"text",true);
  const connector=flowField(details,"Required connector",step.connector,"text",true);
  const needs=[];
  if(previous.length){
    add(box,"small","","Wait for");
    previous.forEach((prev,i)=>{
      const label=add(box,"label","flowCheck");
      const input=add(label,"input");
      input.type="checkbox";
      input.checked=step.needs?step.needs.includes(prev.key):i===previous.length-1;
      add(label,"span","","Step "+(i+1)+" · "+(prev.name.value||"Untitled"));
      needs.push({input,key:prev.key});
    });
  }
  return {box,key,name,read:()=>({key,name:name.value,kind:kind.value,assignee:owner.value,
    instruction:instruction.value,output:output.value,skill:skill.value,connector:connector.value,
    needs:needs.filter(n=>n.input.checked).map(n=>n.key)})};
}
function flowEditor(source={}){
  const root=flowWindow(source.id?"Edit workflow":"New workflow","New versions apply to future runs. Existing runs keep their original steps.");
  flowNav(root,"All workflows",()=>flowIndex(false));
  const form=add(root,"form","flowForm");
  const name=flowField(form,"Workflow name",source.name);
  const trigger=flowField(form,"When to use it",source.trigger);
  const inputLabel=flowField(form,"Input name",source.inputLabel);
  inputLabel.placeholder="Address, invoice number, request…";
  const list=add(form,"div"),steps=[];
  const bar=add(form,"div","flowBar");
  const remove=flowNav(bar,"Remove last step",()=>{
    steps.pop().box.remove();
    remove.disabled=steps.length<2;
  });
  const append=step=>{
    const item=flowStepEditor(list,step,steps);
    steps.push(item);
    remove.disabled=steps.length<2;
    return item;
  };
  for(const step of source.steps??[{}])append(step);
  action(bar,"Add step",()=>append({}).name.focus(),"secondary");
  add(form,"button","primary","Save workflow").type="submit";
  const requestId=crypto.randomUUID();
  form.onsubmit=e=>{
    e.preventDefault();
    const workflow={name:name.value,trigger:trigger.value,inputLabel:inputLabel.value,steps:steps.map(s=>s.read())};
    const args={workflow,requestId};
    if(source.id)Object.assign(args,{workflowId:source.id,version:source.version});
    flowWait(root,async()=>{
      await flowCall("workflows_save",args,true);
      if(root.isConnected)flowIndex(false);
    });
  };
}
function flowDetail(runId){
  const root=flowWindow("Run details","Each step belongs to this request only.");
  const bar=add(root,"div","flowBar");
  flowNav(bar,"All runs",()=>flowIndex(true));
  flowNav(bar,"Refresh",()=>flowDetail(runId));
  flowWait(root,async()=>{
    const {run}=await flowCall("runs_read",{runId});
    const update=(action,fields={})=>flowWait(root,async()=>{
      await flowCall("runs_update",{runId,version:run.version,requestId:crypto.randomUUID(),action,...fields},true);
      if(root.isConnected)flowDetail(runId);
    });
    const head=add(root,"div","flowBar");
    add(head,"strong","",run.name+" · v"+run.workflowVersion);
    add(head,"small","flowBadge",run.status);
    add(root,"p","flowInput",run.inputLabel+" · "+run.input);
    if(!run.rejected&&run.status!=="Completed")flowNav(bar,run.paused?"Resume run":"Pause run",()=>update(run.paused?"resume":"pause"));
    for(const step of run.steps)flowStepCard(root,step,run,update);
    const history=add(root,"details","flowHistory");
    add(history,"summary","","History · "+run.history.length);
    for(const entry of [...run.history].reverse()){
      const step=run.steps.find(s=>s.key===entry.stepKey);
      add(history,"p","",[new Date(entry.at).toLocaleString(),entry.action,step?.name,entry.reason].filter(Boolean).join(" · "));
    }
  });
}
function flowStepCard(root,step,run,update){
  const card=add(root,"section","flowCard"),bar=add(card,"div","flowBar");
  add(bar,"strong","",step.name);
  add(bar,"small","flowBadge",step.ready?step.human?"Needs review":"Ready":step.state);
  add(card,"p","",step.assignee+" · "+step.instruction);
  add(card,"small","","Expected · "+step.output);
  if(step.skill||step.connector)add(card,"p","",[step.skill,step.connector].filter(Boolean).join(" · "));
  if(step.result)add(card,"p","flowInput",step.result);
  if(run.paused||run.rejected||step.state==="Done")return;
  const stepKey=step.key;
  if(step.gap)add(card,"p","flowNotice",step.gap);
  if(step.state==="Blocked"){
    add(card,"p","flowNotice",step.reason);
    flowNav(card,"Retry step",()=>update("retry",{stepKey}));
    return;
  }
  if(!step.ready&&step.state!=="Claimed")return;
  const title=step.human?"Review outcome":step.state==="Claimed"?"Result or reason for blocking":"Reason for blocking";
  const text=flowField(card,title,"","textarea");
  const actions=add(card,"div","flowBar");
  flowNav(actions,"Block step",()=>update("block",{stepKey,result:text.value}));
  if(step.human){
    flowNav(actions,"Decline and stop",()=>update("decline",{stepKey,result:text.value}));
    action(actions,"Accept and continue",()=>update("review",{stepKey,result:text.value}),"primary");
  }
  else if(step.state==="Claimed")action(actions,"Submit result",()=>update("submit",{stepKey,result:text.value,claim:step.claim}),"primary");
  else{
    const claim=action(actions,"Claim step",()=>update("claim",{stepKey,skill:step.skill,connector:step.connector}),"primary");
    if(step.skill||step.connector){
      const label=add(card,"label","flowCheck"),check=add(label,"input");
      check.type="checkbox";
      add(label,"span","","I verified the required tools and access.");
      claim.disabled=true;
      check.onchange=()=>{claim.disabled=!check.checked};
    }
  }
}
