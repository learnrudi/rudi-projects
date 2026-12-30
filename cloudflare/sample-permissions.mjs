// Signed-in sandbox only. These recipients have no membership, login or
// write path. A preview is resolved against the current sample's own tabs.
export function sampleRoster(project,allowed){
  const people=[
    ["manager","board",["overview","team","gantt","tasks","board","calendar","library"]],
    ["viewer","gantt",["gantt"]],
    ["contributor","tasks",["tasks","board","calendar"]]
  ];
  const viewers=people.map(([role,first,keys],index)=>({
    id:index+1,member:null,email:role+"@example.org",role,first,tabs:keys.filter(key=>allowed.includes(key))
  }));
  return {viewers,allowed,projectRevision:project.revision,sample:true};
}
