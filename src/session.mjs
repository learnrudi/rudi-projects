const shared=location.protocol==="http:"&&location.hostname==="127.0.0.1"&&location.pathname.startsWith("/plan/");
let revision,failed=false,pending=Promise.resolve();
function saveShared(snapshot){
  unsaved=true;
  storageMessage("Saving shared plan…");
  pending=pending.then(async()=>{
    if(failed)return;
    const res=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({revision,plan:snapshot})});
    if(!res.ok)throw Error("Not saved");
    revision=(await res.json()).revision;
    if(snapshot===plan){unsaved=false;storageMessage("Shared plan saved · Refresh to see agent edits.");notice("Saved to workspace",true)}
  }).catch(()=>{
    failed=true;
    storageMessage("Shared plan changed or disconnected. Save a copy before reloading.",true);
    notice("Changes are local only. Save a copy.");
  });
}
if(openPlan())render();
