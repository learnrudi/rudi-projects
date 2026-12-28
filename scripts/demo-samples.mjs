// Public examples are built from fictional plans only. Never read a saved workspace.
import {createPlan,validatePlan,withCapabilities} from "../src/plan.mjs";
import {examplePlans} from "./examples.mjs";

function attach(plan,taskId,...ids){
  const links=plan.library.taskLinks??=[];
  for(const documentId of ids)links.push({documentId,taskId});
}

function projectExamples(project){
  const recent=[
    [76,"Library grid and document previews","drawer"],
    [79,"Team profiles and assignments","review"],
    [83,"Supervised AI teammates","walk"],
    [84,"Managers for each initiative type","walk"],
    [86,"Task documents and mobile controls","package"],
    [88,"Workspace profiles and sign-in","revoke"]
  ];
  for(const [number,title,task] of recent){
    const id="merge-"+number;
    project.library.items.push({id,title:"#"+number+" · "+title,folder:"GitHub",
      type:"Pull request",url:"https://github.com/learnrudi/rudi-projects/pull/"+number});
    attach(project,task,id);
  }
  project.tasks.find(t=>t.id==="walk").notes="Open Team to check the project manager’s supervisor. Then switch to Operations and follow the refund request to Avery.";
  project.tasks.find(t=>t.id==="spec").name="Define the handoff between people and AI teammates";
  project.tasks.find(t=>t.id==="revoke").comments=[
    {at:"2027-01-13T14:00:00Z",text:"Sam confirmed the viewer can read the plan. Keep the original tab open for the revocation test."}
  ];
}

function campaignExamples(campaign){
  campaign.prospects.find(p=>p.id==="avery").nextAction="Walk through the Operations example";
  campaign.tasks.find(t=>t.id==="setup").notes="Open Operations. Show how Avery reviews a refund and Jamie checks the reply drafts.";
  campaign.deliverables=[
    {id:"messages",name:"Two invitations for review",owner:"Outreach Agent",due:"2027-01-13",
      status:"In review",criteria:"Alex checks the wording and contact preferences before outreach.",
      notes:"Review Avery and Robin in Sequences. Pause follow-ups when someone replies."},
    {id:"agenda",name:"Shared inbox walkthrough",owner:"Jordan Park",due:"2027-01-15",
      status:"Planned",criteria:"Show how a person approves an exception.",notes:"Use the sample queue and meeting agenda."}
  ];
  attach(campaign,"approve","file-0");
  attach(campaign,"setup","file-1");
  attach(campaign,"meeting","file-1");
}

export function demoSamples(){
  const [project,outreach,operation]=examplePlans();
  const campaign=withCapabilities(outreach,["outreach","deliverables"]);
  projectExamples(project);
  campaignExamples(campaign);
  attach(operation,"triage-2","file-1","file-2");
  attach(operation,"refund","file-2","file-3");
  attach(operation,"review","file-3");
  return [project,campaign,operation].map(plan=>{
    const supervisor=plan.type==="role"?"Avery Chen":"Alex Rivera";
    const manager=createPlan(plan.name,plan.month,plan.type,supervisor).team.find(m=>m.type==="agent");
    const teamGroup={project:"Product",campaign:"Outreach",role:"Support"}[plan.type];
    const team=[...plan.team,manager].map(member=>({...member,teamGroup}));
    return validatePlan({...plan,team});
  });
}
