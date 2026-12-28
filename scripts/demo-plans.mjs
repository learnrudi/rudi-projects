// Only built-in sample types and browser drafts opened in this tab determine navigation.
const demoLinks={home:"/workspace",label:"Workspace overview",portfolio:"/portfolio",sample:true};
const draftListKey="rudi-demo:session-drafts";
const draftPath=/^\/\?draft=[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}(?:&new=(?:project|campaign|role))?$/;

function demoSource(sample,path){
  try{
    const saved=planStore(()=>window.localStorage,path,"example-"+sample.type+"-v1").load();
    if(saved?.type===sample.type)return saved;
  }catch{
    // The gallery remains usable without browser storage.
  }
  return sample;
}

function hasOriginalDraft(){
  try{return !!planStore(()=>localStorage,"/","base").load()}catch{return false}
}

function sessionDrafts(){
  try{
    const paths=JSON.parse(sessionStorage.getItem(draftListKey)??"[]");
    if(Array.isArray(paths))return paths.filter(p=>typeof p==="string"&&draftPath.test(p));
  }catch{ /* No drafts to show when storage is unavailable. */ }
  return [];
}

function demoEntries(samples){
  const entries=samples.map(sample=>{
    const slug=sample.type;
    const path="/?example="+slug;
    return {slug,path,source:demoSource(sample,path)};
  });
  for(const path of new Set(sessionDrafts())){
    try{
      const source=planStore(()=>localStorage,path,"base").load();
      if(source)entries.push({slug:new URLSearchParams(path.slice(2)).get("draft"),path,source});
    }catch{ /* One invalid draft must not hide the other initiatives. */ }
  }
  return entries;
}

function demoProjects(samples){
  return demoEntries(samples).map(({slug,path,source})=>{
    const rows=source.tasks.map(({name,group,start,end,kind,status})=>({name,group,start,end,kind,status}));
    const groups=[...new Set([...(source.sections??[]),...rows.map(row=>row.group)])];
    return {slug,path,name:source.name,rows,groups};
  });
}
