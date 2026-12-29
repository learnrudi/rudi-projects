// A draft stays in this dialog. Only the separate operator can provision a workspace.
function onboardCustomer(){
  const dialog=node(document.body,"dialog",undefined,"clientDialog");
  const form=node(dialog,"form");
  form.autocomplete="off";
  node(form,"h2","Onboard customer").id="onboardingTitle";
  dialog.setAttribute("aria-labelledby","onboardingTitle");
  const intro=node(form,"p","Plan a separate customer workspace. Previewing creates no client label, resources or access.");
  const fields=node(form,"div",undefined,"onboardingFields");
  function field(label,kind,max){
    const wrapper=node(fields,"label",label,"clientField");
    const control=node(wrapper,kind==="select"?"select":"input");
    if(kind!=="select")control.type=kind;
    if(max)control.maxLength=max;
    control.required=true;
    return control;
  }
  const client=field("Organization name","text",48);
  const mode=field("Starting workspace","select");
  for(const [id,title] of [["campaign","Outreach campaign"],["project","Editable project"],["portal","Read-only client portal"]])
    mode.add(new Option(title,id));
  const hint=node(fields,"p");
  const project=field("First initiative","text",80);
  const month=field("Starting month","month");
  month.value=new Date().toISOString().slice(0,7);
  const review=node(form,"div",undefined,"onboardingFields");
  const error=node(form,"div",undefined,"clientError");
  error.setAttribute("role","alert");
  const controls=node(form,"div",undefined,"clientActions");
  button(controls,"Cancel",()=>dialog.close());
  const back=button(controls,"Edit",()=>show(false));
  const next=node(controls,"button","Review setup","primary");
  next.type="submit";
  function show(open){
    fields.hidden=intro.hidden=next.hidden=open;
    review.hidden=back.hidden=!open;
    error.textContent="";
    if(!open)review.replaceChildren();
  }
  form.oninput=()=>{error.textContent=""};
  mode.onchange=()=>{
    hint.textContent=mode.value==="campaign"?"Track prospects, draft sequences and organize the pipeline. No messages are sent.":
      mode.value==="portal"?"The owner edits privately. Viewers see only approved content.":"The owner manages access. Contributors can edit shared tasks.";
  };
  mode.onchange();
  show(false);
  form.onsubmit=e=>{
    e.preventDefault();
    if(fields.hidden)return;
    try{
      const {draft,host,worker,database,bucket}=customerDraft({version:1,client:client.value.trim(),mode:mode.value,
        project:project.value.trim(),month:month.value});
      show(true);
      node(review,"strong",host);
      node(review,"p",mode.selectedOptions[0].text+" · "+draft.project+" · "+draft.month);
      const resources=node(review,"dl");
      for(const [label,name] of [["Worker",worker],["D1",database],["Private R2",bucket],["Optional private repository",worker]]){
        node(resources,"dt",label);
        node(resources,"dd",name);
      }
      node(review,"p","Copy these settings into Launch Project on the operator Mac. Review branding, owner, access and usage charges there. MCP and repository access need separate approval.");
      const details=node(review,"details");
      node(details,"summary","View setup text");
      const code=node(details,"textarea");
      code.setAttribute("aria-label","Setup text");
      code.readOnly=true;
      code.value=JSON.stringify(draft);
      const copy=button(review,"Copy setup",async()=>{
        try{await navigator.clipboard.writeText(code.value);copy.textContent="Copied"}
        catch{details.open=true;code.select();error.textContent="Copy the selected text manually."}
      },"primary");
      copy.focus();
    }catch(err){error.textContent=err.message}
  };
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
}
