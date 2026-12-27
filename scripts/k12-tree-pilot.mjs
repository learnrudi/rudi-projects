// Fictional K–12 rehearsal only. Always start in a fresh, private OS temp
// directory. No plan path, user configuration or registration is imported.
import {mkdirSync,mkdtempSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createPlan,encodePlan} from "../src/plan.mjs";
import {initiativeWorkspace} from "../src/workspace.mjs";
import {serve} from "../src/serve.mjs";

export const id="k12-ai-readiness";
const groups=[
  ["Pilot scope","Outline","Recruitment","Restrictions","Success measures","Budget","Pilot charter"],
  ["District setup","Schools","Groups","District roles","Test accounts","Coordinator access","School list"],
  ["Assessment","Question wording","Survey sections","Branch rules","Scoring weights","Response options","Question set"],
  ["Privacy","Consent","Free text","Retention","Disclosure rules","Minimum group size","Privacy review"],
  ["Invitation rehearsal","Sample links","Message draft","Expiry","Reminders","Duplicate handling","Invitation pack"],
  ["Collection","Keyboard navigation","Mobile view","Device changes","Answer recovery","Closing a wave","Collection review"],
  ["Reporting","Summary figures","Suppression","Charts","Review notes","Action planning","Report release"],
  ["Handover","Runbook","Training","Support","Feedback","Recovery","Archive"]
];
const roles=["Initiative Manager","Engineer","Designer","Assessment specialist","Tester","Analyst",
  "Privacy reviewer","Release engineer","Partnerships specialist"];
const outputs=["Pilot charter","School list","Question set","Privacy checklist","Invitation pack",
  "Collection guide","Sample report","Action plan","Handover guide"];
const day=n=>"2027-01-"+String(n).padStart(2,"0");

function samplePlan(){
  const plan=createPlan("K–12 AI Readiness · Fictional pilot","2027-01");
  plan.endDate=day(31);
  plan.objective="Rehearse a district survey with fictional schools. All work and approvals here are simulated.";
  plan.capabilities=["deliverables"];
  plan.team=[{name:"Pilot owner",type:"human",role:"District sponsor"},
    ...roles.map(name=>({name,type:"agent",supervisor:"Pilot owner",role:name}))];
  plan.sections=groups.map(([group])=>group);
  plan.tasks=groups.flatMap(([group,...items],index)=>items.map((item,step)=>{
    const n=index*6+step;
    const decision=step===5&&index<7;
    const start=day(index*3+step+1);
    return {id:"work-"+(n+1),group,name:decision?"Approve "+item.toLowerCase():item,
      kind:decision?"decision":"work",start,end:start,needs:step?["work-"+n]:[],
      assignee:decision?"Pilot owner":roles[n%roles.length],lead:"",notes:"Synthetic rehearsal",
      ...(n<35?{completedOn:start}:{}),status:n<35?"Done":n<37?"In progress":"Planned"};
  }));
  plan.deliverables=outputs.map((name,i)=>({id:"sample-"+i,name,owner:"Pilot owner",
    status:i<3?"Accepted":"Planned",due:day(6+3*i),criteria:"Check the fictional "+name.toLowerCase()+"."}));
  plan.library={folders:["Guides"],items:[{id:"guide",folder:"Guides",title:"Rehearsal guide",
    filename:"guide.txt",data:Buffer.from("Fictional school exercise").toString("base64")}]};
  return plan;
}

export function createRehearsal(){
  const raw=encodePlan(samplePlan(),id);
  const root=mkdtempSync(join(tmpdir(),"workforce-k12-"));
  const folder=join(root,id);
  for(const area of ["documents","research","deliverables","activity/handoffs","activity/reviews","activity/evidence"])
    mkdirSync(join(folder,area),{recursive:true,mode:0o700});
  const save=(name,data)=>writeFileSync(join(folder,name),data,{mode:0o600,flag:"wx"});
  save("README.md","# Fictional K–12 pilot\n\nOnly initiative.rudi.json holds project state. All data is disposable.\n");
  save("activity/evidence/example.txt","Synthetic verification example.\n");
  save("initiative.rudi.json",raw);
  return root;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);
  if(args.length&&(args.length!==1||args[0]!=="--serve"))
    throw Error("Use no arguments or --serve. This demo cannot open an existing directory.");
  const root=createRehearsal();
  console.log(root);
  if(args.length)serve(initiativeWorkspace(root),id);
}
