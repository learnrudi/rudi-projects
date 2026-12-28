// Staging is a separate entry point with no storage bindings or real plan IDs.
const first="a0000000-0000-4000-8000-000000000001";
const second="a0000000-0000-4000-8000-000000000002";
const example={
  name:"Orchard launch",type:"project",month:"2027-01",objective:"Prepare the pilot for review.",
  team:[{name:"Sam",type:"human",role:"Lead"},{name:"Iris",type:"agent",role:"Analyst",supervisor:"Sam"}],
  tasks:[
    {id:"t1",name:"Review sample brief",assignee:"Sam",status:"Planned",end:"2027-01-08"},
    {id:"t2",name:"Check measurements",assignee:"Iris",status:"Blocked",end:"2027-01-09"},
    {id:"t3",name:"Draft pilot summary",assignee:"Iris",status:"Done",end:"2027-01-06"}
  ],
  library:{items:[{id:"guide",title:"Sample brief",type:"Guide"}],taskLinks:[{taskId:"t1",documentId:"guide"}]}
};
const rows=[
  {id:first,role:"owner",linkedMember:"Sam",document:JSON.stringify(example)},
  {id:second,role:"viewer",tabs:'["overview"]',document:JSON.stringify({
    ...example,name:"Training campaign",type:"campaign",objective:"Plan a workshop."
  })}
];
export const synthetic={
  name:"RUDI Workspace staging · synthetic examples",synthetic:true,
  async list(offset,limit){
    return {rows:rows.slice(offset,offset+limit),nextOffset:rows.length>offset+limit?offset+limit:null};
  },
  async get(id){return rows.find(row=>row.id===id)}
};
