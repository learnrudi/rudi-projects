function versionValue(value){
  if(value===undefined||value===""||Array.isArray(value)&&!value.length)return "—";
  if(Array.isArray(value))return value.map(versionValue).join(" · ");
  if(value&&typeof value==="object")return Object.entries(value)
    .map(([key,v])=>versionField(key)+" · "+versionValue(v)).join("\n");
  return String(value);
}

function versionField(key){
  const titles={needs:"Dependencies",parentId:"Parent task",group:"Section",taskIds:"Linked tasks",
    end:"Finish",strategy:"Approach",target:"Success measure",sections:"Sections"};
  return titles[key]??(key.charAt(0).toUpperCase()+key.slice(1).replace(/[A-Z]/g,c=>" "+c.toLowerCase()));
}

function versionChanges(root,changes){
  if(!changes.length)return add(root,"p","managerOwner","No differences in the recorded scope.");
  const counts=["Added","Changed","Removed"].map(kind=>[kind,changes.filter(c=>c.change===kind).length]);
  add(root,"h3","",counts.filter(([,n])=>n).map(([kind,n])=>n+" "+kind.toLowerCase()).join(" · "));
  for(const change of changes){
    const row=add(root,"details","versionChange");
    row.open=changes.length<=5;
    add(row,"summary","",change.change+" · "+change.name);
    if(change.id)add(row,"span","managerStatus",change.area+" · "+change.id);
    for(const {key,before,after} of change.values){
      const field=add(row,"div","versionDelta");
      add(field,"strong","",versionField(key));
      if(before!==undefined)add(field,"div","versionOld","Before · "+versionValue(before));
      if(after!==undefined)add(field,"div","versionNew","After · "+versionValue(after));
    }
  }
}

function versionDetails(root,snapshot){
  for(const [key,value] of Object.entries(snapshot.brief)){
    if(!value)continue;
    add(root,"h3","",versionField(key));
    add(root,"div","versionText",versionValue(value));
  }
  for(const section of snapshot.sections){
    const rows=snapshot.tasks.filter(t=>t.group===section);
    add(root,"h3","",section+" · "+rows.length);
    for(const task of rows)versionDetail(root,task,task.name+" · "+task.status);
  }
  for(const [name,rows] of [["Decisions",snapshot.decisions??[]],["Deliverables",snapshot.deliverables],["Library references",snapshot.evidence]]){
    if(rows.length)add(root,"h3","",name);
    for(const row of rows)versionDetail(root,row,row.name??row.title??row.id);
  }
}
function versionDetail(root,item,title){
  const row=add(root,"details","versionChange");
  add(row,"summary","",title);
  add(row,"div","versionText",versionValue(item));
}

const versionErrors={
  400:"Check the name and try again.",
  403:"Owner access is no longer available. Reopen the initiative.",
  409:"The plan or version list changed. Reload and review the latest plan.",
  413:"This change exceeds the saved plan size limit.",
  422:"Check the earlier dates, tasks and dependencies. Workspace could not safely apply this scope."
};

function historyActions({run,request,navigate,visible,summary,refresh,number}){
  function dialog(title,subtitle){
    showPanel("Version history",title,subtitle,palette[0][0]);
    const root=add(content,"div","managerReport versionReport");
    add(root,"div","managerStatus").setAttribute("role","status");
    return root;
  }
  function buttons(root,label,save){
    const actions=add(root,"div","editActions");
    action(actions,"Cancel",()=>panel.close(),"cancel");
    action(actions,label,()=>run(save),"saveEdit");
  }
  function promptName(row,copy){
    const title=copy?"Make a copy":"Name this version";
    const root=dialog(title,copy?
      "Creates a private initiative with the saved plan. People, access, files, automation and history stay with the original.":
      row.number?"Give V"+row.number+" a name you’ll recognize.":"Save the current plan as a named version.");
    const {form,field}=editor(root);
    const label=copy?"Initiative name":"Version name";
    const input=field(label,"text",copy?("Copy of "+plan.name).slice(0,90):row.named?row.label:"",
      {required:true,max:copy?90:100,wide:true});
    const requestId=crypto.randomUUID();
    const actions=add(form,"div","editActions");
    action(actions,"Cancel",()=>panel.close(),"cancel");
    add(actions,"button","saveEdit",copy?"Make a copy":"Save").type="submit";
    form.onsubmit=event=>{
      event.preventDefault();
      const label=input.value.trim(),from=row.number;
      if(!label){
        input.setCustomValidity("Enter a name.");
        input.reportValidity();
        return;
      }
      run(async()=>{
        if(copy){
          const {slug}=await request("copy",{label,from,requestId});
          location.assign("/workspace/plans/"+slug);
          return;
        }
        if(from)await request("rename",{label,from});
        else await request("save",{label,reason:"Named the current plan."});
        panel.close();
        await refresh();
      });
    };
    input.oninput=()=>input.setCustomValidity("");
    input.select();
    input.focus();
  }
  function restore(row){
    run(async()=>{
      const from=row.number;
      const {changes,review}=await request("preview",{from});
      if(!changes.length){
        dialog("No changes to restore","The current plan already matches the restorable parts of V"+from+".");
        return;
      }
      const root=dialog("Restore this version?","Restore "+summary(row)+" as a new version. Later tasks, progress and decisions stay in place. You can still open the previous plan.");
      const detail=add(root,"details","versionChange");
      add(detail,"summary","","Review "+changes.length+" change"+(changes.length===1?"":"s"));
      versionChanges(detail,changes);
      buttons(root,"Restore",async()=>{
        await request("restore",{from,review,reason:"Restored V"+from+" from version history."});
        navigate(0);
      });
    });
  }
  function trash(row){
    const root=dialog("Delete this and older versions?","Move V"+row.number+" and all earlier versions to Trash. You can recover them from version history. The current plan stays the same.");
    buttons(root,"Move to Trash",async()=>{
      await request("trash",{from:row.number});
      if(number)return navigate(0,true);
      panel.close();
      await refresh();
    });
  }
  function recover(){
    run(async()=>{
      await request("recover",{from:0});
      await refresh();
    });
  }
  function compare(row){
    const root=dialog("Compare versions","Compare "+summary(row)+" with another version.");
    const {form,field}=editor(root);
    const choices=visible().filter(v=>!v.current&&v.number!==row.number).map(v=>[String(v.number),summary(v)]);
    const target=field("Compare with","select","0",{choices:[["0","Current version"],...choices],wide:true});
    const result=add(root,"div");
    form.onsubmit=event=>event.preventDefault();
    target.onchange=()=>run(async()=>{
      result.replaceChildren();
      const {changes}=await request("compare",{from:row.number,to:Number(target.value)});
      versionChanges(result,changes);
    });
    target.onchange();
  }
  function details(row){
    run(async()=>{
      const {snapshot,reason,changes}=await request("view",{from:row.number});
      const root=dialog("Saved details",summary(row));
      add(root,"p","versionText",reason);
      if(changes){
        const details=add(root,"details","versionChange");
        add(details,"summary","","What changed in this save");
        versionChanges(details,changes);
      }
      versionDetails(root,snapshot);
    });
  }
  function reviewSuggestion(item){
    const title=item.rename?"Name V"+item.number+"?":"Create V"+item.number+"?";
    const root=dialog(title,item.rename?
      "An agent suggested a name for the current version. The saved plan stays the same.":
      "An agent suggested saving the current plan as a milestone. Review the name and reason before you approve.");
    const {form,field}=editor(root);
    const name=field("Version name","text",item.label,{required:true,max:100,wide:true});
    const reason=field("Reason","textarea",item.reason,{required:true,max:600,wide:true});
    const actions=add(form,"div","editActions");
    async function decide(approve){
      const changes=approve?{label:name.value.trim(),reason:reason.value.replace(/[\r\n\t]+/g," ").trim()}:{};
      await request(approve?"approve":"decline",{proposalId:item.id,...changes});
      panel.close();
      await refresh();
      notice(approve?"Saved V"+item.number:"Suggestion declined.");
    }
    action(actions,"Decline",()=>run(()=>decide(false)),"cancel");
    action(actions,"Cancel",()=>panel.close(),"cancel");
    add(actions,"button","saveEdit","Approve").type="submit";
    form.onsubmit=event=>{
      event.preventDefault();
      run(()=>decide(true));
    };
  }
  return {restore,trash,recover,compare,details,reviewSuggestion,name:row=>promptName(row,false),copy:row=>promptName(row,true)};
}
