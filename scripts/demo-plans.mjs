// Only built-in sample types determine storage keys and navigation paths.
const demoLinks={home:"/?draft="+crypto.randomUUID(),label:"All examples",portfolio:"/portfolio",sample:true};
function demoProjects(samples){
  return samples.map(sample=>{
    const slug=sample.type;
    const path="/?example="+slug;
    let saved;
    try{
      saved=planStore(()=>window.localStorage,path,"example-"+slug+"-v1").load();
    }catch{
      // The gallery remains usable without browser storage.
    }
    const source=saved?.type===slug?saved:sample;
    const rows=source.tasks.map(({name,group,start,end,kind,status})=>({name,group,start,end,kind,status}));
    const groups=[...new Set([...(source.sections??[]),...rows.map(row=>row.group)])];
    return {slug,path,name:source.name,rows,groups};
  });
}
