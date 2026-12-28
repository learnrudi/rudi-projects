// One short-lived, keyboard-accessible picker shared by both schedule views.
// Only the adapter knows whether a role is editable or a transfer is allowed.
async function openAssignment(task,trigger,field){
  const popup=add(document.body,"dialog","assignmentPicker");
  const assigning=field==="assignee";
  const label=assigning?"Assigned to":field==="lead"?"Role":"Status";
  popup.setAttribute("aria-label",assigning?"Assign work":"Change "+label.toLowerCase());
  const heading=add(popup,"div","pickerHeading");
  add(heading,"strong","",label);
  add(popup,"small","pickerMeta",task.name);
  const close=action(heading,"×",()=>popup.close(),"pickerClose");
  close.setAttribute("aria-label","Close "+label.toLowerCase());
  let saving=false;
  popup.oncancel=e=>{if(saving)e.preventDefault()};
  popup.onclose=()=>{
    popup.remove();
    const target=assigning?"owner":field==="lead"?"lead":"badge";
    const part=rows.get(task.id)?.[target];
    (part?.getClientRects().length?part:workFilters.clear).focus({preventScroll:true});
  };
  popup.onclick=e=>{
    if(e.target!==popup||saving)return;
    const r=popup.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)popup.close();
  };
  function place(){
    const r=trigger.getBoundingClientRect();
    const {width,height}=popup.getBoundingClientRect();
    popup.style.left=Math.max(8,Math.min(r.left,innerWidth-width-8))+"px";
    const top=r.bottom+3+height<=innerHeight-8?r.bottom+3:r.top-3-height;
    popup.style.top=Math.max(8,Math.min(top,innerHeight-height-8))+"px";
  }
  const status=add(popup,"small","pickerMessage",hosted?"Checking assignments…":"");
  status.setAttribute("role","status");
  popup.showModal();
  place();
  try{
    const model=editing?localOptions(task,field):await hostedOptions(task,()=>popup.open);
    if(!popup.open||!model)return;
    status.textContent="";
    let from=model.assigned[0]?.id??(editing?"":null);
    let selected=from;
    let input;
    if(model.assigned.length>1){
      const label=add(popup,"label","pickerField","Replace");
      const select=add(label,"select");
      for(const member of model.assigned)add(select,"option","",member.name).value=member.id;
      select.onchange=()=>{
        from=selected=select.value;
        populate();
      };
    }
    const choices=add(popup,"div","pickerChoices");
    if(field==="lead"){
      input=add(popup,"input","customRole");
      input.setAttribute("aria-label","Custom role");
      input.placeholder="Enter a custom role";
      input.maxLength=80;
      input.oninput=()=>{
        selected=input.value.trim()||from;
        refresh();
      };
      input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)save.click()};
    }
    const footer=add(popup,"div","pickerActions");
    action(footer,"Cancel",()=>popup.close(),"cancel");
    const save=action(footer,editing?"Apply":"Confirm handoff",async()=>{
      if(saving||save.disabled)return;
      saving=true;
      popup.inert=true;
      try{
        await model.save(from,selected);
        popup.close();
      }catch(error){
        if(hosted)return blockView();
        status.textContent=error.message;
      }finally{
        saving=false;
        popup.inert=false;
      }
    },"saveEdit");
    function refresh(){
      save.disabled=selected===from;
      for(const choice of choices.children)
        choice.setAttribute("aria-pressed",String(choice.value===(selected??"")));
    }
    function populate(){
      const currentMember=model.assigned.find(m=>m.id===from);
      const options=model.options(from);
      choices.replaceChildren();
      if(currentMember){
        const member=assigning?plan.team.find(m=>m.name===currentMember.name):null;
        options.unshift({...member,...currentMember});
      }
      for(const m of options){
        const option=button(choices,"pickerChoice",m.name,()=>{
          if(input)input.value="";
          selected=m.id;
          refresh();
        });
        option.value=m.id;
        option.disabled=!!m.disabled;
        const agent=assigning&&m.type==="agent";
        add(option,"span",agent?"agentName":"",m.name);
        if(agent)add(option,"small","","AI teammate");
      }
      if(hosted&&options.length<=(currentMember?1:0))status.textContent="No handoffs available for this assignment.";
      else status.textContent=model.hint||"";
      refresh();
    }
    populate();
    place();
    const initial=choices.querySelector('[aria-pressed=true]')||choices.firstElementChild;
    initial?.focus({preventScroll:true});
    if(initial)choices.scrollTop=initial.offsetTop-choices.offsetTop;
  }catch(error){
    if(!popup.open)return;
    if(hosted)return blockView();
    status.textContent=error.message;
  }
}
