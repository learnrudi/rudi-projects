// Installed only on the new public host. Use an explicit file selection and a
// fresh storage key. No transfer window, network request or overwrite.
function offerDemoImport(){
  if(location.origin!=="https://demo.learnrudi.com")return;
  const menu=get("moreActions");
  // Operations use "role" in stored plans and "operation" in the public picker.
  const view=()=>plan.type==="role"?"operation":plan.type;
  const open=action(menu.querySelector(".commands"),"Import JSON",()=>{
    menu.open=false;
    if(unsaved){
      notice("Save a copy of your current edits before opening another draft.");
      return;
    }
    const chooser=document.createElement("input");
    chooser.type="file";
    chooser.accept=".json,application/json";
    chooser.onchange=async()=>{
      const file=chooser.files[0];
      if(!file)return;
      try{
        const draft=decodePlan(await file.text()).plan;
        if(!gallery&&draft.type!==plan.type){
          notice("Choose the matching demo initiative before importing.");
          return;
        }
        const uuid=crypto.randomUUID();
        const path=gallery?"/?draft="+uuid:location.pathname+"?view="+view()+"&copy="+uuid;
        const edition=gallery?"base":decodePlan(get("baseline").textContent).edition;
        const target=planStore(()=>localStorage,path,edition);
        if(target.load()||!target.save(draft)){
          notice("Could not save a new copy. Your drafts are unchanged.");
          return;
        }
        location.assign(path);
      }catch{
        notice("Could not open this demo file. Check the JSON file and browser storage.");
      }
    };
    chooser.click();
  });
  get("exportPlan").after(open);
  controlIcon(open,"copy");
  const previous=action(menu.querySelector(".commands"),"Open original demo",()=>{
    const old=new URL("https://demo.workspace.learnrudi.com/");
    if(gallery)old.search="?examples";
    else{
      old.pathname=location.pathname.slice("/workspace".length);
      old.searchParams.set("view",view());
    }
    window.open(old.href,"_blank","noopener");
  });
  controlIcon(previous,"workspace");
}
offerDemoImport();
