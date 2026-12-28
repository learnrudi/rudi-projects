// Only built-in sample types determine storage keys and navigation paths.
const demoLinks={home:"/?draft="+crypto.randomUUID(),label:"All examples",portfolio:"/portfolio",sample:true};
function demoSource(sample,path){
  try{
    const saved=planStore(()=>window.localStorage,path,"example-"+sample.type+"-v1").load();
    if(saved?.type===sample.type)return saved;
  }catch{
    // The gallery remains usable without browser storage.
  }
  return sample;
}
function demoProjects(samples){
  return samples.map(sample=>{
    const slug=sample.type;
    const path="/?example="+slug;
    const source=demoSource(sample,path);
    const rows=source.tasks.map(({name,group,start,end,kind,status})=>({name,group,start,end,kind,status}));
    const groups=[...new Set([...(source.sections??[]),...rows.map(row=>row.group)])];
    return {slug,path,name:source.name,rows,groups};
  });
}
