// Reuse the same records and permissions in each campaign view.
function campaignFollowUps(root){
  const allowed=viewKeys();
  const tab=allowed.includes("pipeline")?"pipeline":allowed.includes("prospects")?"prospects":null;
  if(!tab)return;
  const upcoming=scopedPlan.prospects.filter(p=>p.followUp&&!["Won","Lost","Do not contact"].includes(p.stage))
    .sort((a,b)=>a.followUp.localeCompare(b.followUp)).slice(0,3);
  if(!upcoming.length)return;
  const block=add(root,"section","followUps");
  const head=add(block,"div","followHead");
  add(head,"h3","","Next follow-ups");
  action(head,"View "+tab+" →",()=>selectSection(tab));
  for(const person of upcoming){
    const edit=tabLevel(tab)==="edit";
    const line=edit?button(block,"followRow",person.name+", "+shortDate(person.followUp)+", "+(person.nextAction||person.stage),()=>recordForm("prospect",person)):add(block,"div","followRow");
    add(line,"b","",person.name);
    add(line,"span","",person.nextAction||person.stage);
    add(line,"time","",shortDate(person.followUp)).dateTime=person.followUp;
  }
}

function prospectDraft(cell,person){
  const drafts=plan.sequences.filter(s=>s.prospectId===person.id);
  const writable=tabLevel("sequences")==="edit";
  if(!drafts.length&&(!writable||person.stage==="Do not contact"))return;
  const label=drafts.length===1?"View draft":drafts.length?drafts.length+" drafts":"Draft sequence";
  const control=action(cell,label,()=>{
    if(!drafts.length)return recordForm("sequence",null,{name:person.name+" outreach",prospectId:person.id});
    if(writable&&drafts.length===1)return recordForm("sequence",drafts[0]);
    filters.set("sequences",{query:person.name,page:0});
    selectSection("sequences");
  });
  control.setAttribute("aria-label",label+" for "+person.name);
}

function campaignStage(row,person,editable){
  const cell=add(row,"td","campaignState");
  cell.dataset.state=person.stage;
  if(!editable)return add(cell,"span","",person.stage);
  const menu=add(cell,"select");
  menu.setAttribute("aria-label","Stage for "+person.name);
  for(const s of stages)add(menu,"option","",s).value=s;
  menu.value=person.stage;
  menu.onchange=()=>commit(editRecord(plan,"prospect",{id:person.id,stage:menu.value}));
}

function sequenceCells(row,item,recipient){
  const recipientCell=add(row,"td","recipient",recipient?.name||"Reusable template");
  if(recipient)add(recipientCell,"small","",recipient.company);
  const channels=[];
  if(item.connection||item.followup)channels.push("LinkedIn");
  if(item.subject||item.email)channels.push("Email");
  add(row,"td","channels",channels.join(" + ")||"—");
  const status=recipient?.stage==="Do not contact"?"Do not contact":"Draft";
  const state=add(row,"td","campaignState");
  state.dataset.state=status;
  add(state,"span","",status);
}

function campaignTable(list,items,key,people,writable){
  const prospect=key==="prospects";
  const pipeline=key==="pipeline";
  const drafts=prospect&&viewKeys().includes("sequences");
  const table=add(list,"table","campaignTable "+key);
  const name=get(key+"Tab").textContent;
  table.setAttribute("aria-label",name);
  const headings=prospect?["Prospect","Job opening","Stage",...(drafts?["Sequence"]:[])]:
    pipeline?["Prospect","Next action","Owner","Follow-up","Stage"]:["Sequence","Recipient","Channel","Status"];
  const head=add(add(table,"thead"),"tr");
  for(const label of headings)add(head,"th","",label).scope="col";
  const body=add(table,"tbody");
  for(const item of items){
    const row=add(body,"tr","recordLine");
    const title=add(row,"th","contact");
    title.scope="row";
    const type=key==="sequences"?"sequence":"prospect";
    if(writable)action(title,item.name,()=>recordForm(type,item),"itemTitle");
    else add(title,"span","itemTitle",item.name);
    if(key==="sequences"){
      sequenceCells(row,item,people.get(item.prospectId));
      continue;
    }
    add(title,"small","",item.company);
    if(pipeline){
      add(row,"td","nextAction",item.nextAction||"No next action");
      add(row,"td","contactOwner",item.owner||"Unassigned");
      add(row,"td","followDate",item.followUp?shortDate(item.followUp):"—");
    }else{
      const opening=add(row,"td","opening",item.opening||item.role||"—");
      const info=[item.opening&&item.role,item.priority&&"Priority "+item.priority].filter(Boolean);
      if(info.length)add(opening,"small","",info.join(" · "));
    }
    campaignStage(row,item,pipeline&&writable);
    if(drafts)prospectDraft(add(row,"td","draftLink"),item);
  }
}
