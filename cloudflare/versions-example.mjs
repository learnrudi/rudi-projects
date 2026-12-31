// Disposable loopback simulator only. Keep the ordinary preview and the staging
// setup unchanged. The example models changes to a community project.
import {createPlan,validatePlan} from "../src/plan.mjs";
import {upgradeD1Schema} from "./schema-upgrades.mjs";
import {proposeMilestone} from "./version-proposals.mjs";
import {checkpointBatch} from "./version-checkpoints.mjs";
import {versionRequest} from "./initiative-versions.mjs";
import {sampleOwner} from "./sandbox.mjs";

const slug="w-"+"1".repeat(64);
const task=(id,name,group,day,needs=[])=>({
  id,name,group,kind:"work",start:"2027-01-"+day,end:"2027-01-"+day,
  status:"Planned",assignee:"",lead:"",needs,notes:""
});

export async function seedVersions(db){
  await upgradeD1Schema(db,"rudi");
  const env={CLIENT:"rudi",DB:db,WORKSPACE_OWNER:sampleOwner};
  const actor={email:sampleOwner,sub:"sample-owner"};
  const plan=createPlan("Neighborhood workshops","2027-01","project","Jordan Example");
  plan.objective="Bring 20 neighbors together for one Saturday workshop.";
  plan.strategy="Run a single session at the library.";
  plan.target="20 registrations";
  const venue=task("venue","Reserve the library","Preparation","05");
  const event=task("session","Host the Saturday workshop","Workshops","16",["venue"]);
  const decision={...task("limit","Approve the room capacity","Preparation","06",["venue"]),kind:"decision"};
  const materials={...task("materials","Print the workshop guides","Workshops","16"),parentId:"session"};
  plan.tasks=[venue,decision,event,materials];
  plan.deliverables=[{id:"guide",name:"Workshop guide",owner:"Jordan Example",due:"2027-01-15",
    criteria:"Include the exercise and reading list."}];
  async function checkpoint(head,label,reason){
    const revision=crypto.randomUUID();
    const time=new Date(Date.now()-[75,20,0][head]*60000).toISOString();
    await db.prepare("UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=? WHERE slug=?")
      .bind(JSON.stringify(validatePlan(plan)),revision,actor.sub,time,slug).run();
    const saved=await versionRequest(env,actor,slug,{action:"save",head,revision,label,reason},time);
    if(saved.status!==200)throw Error("Sample version was not saved.");
  }
  await checkpoint(0,"One Saturday workshop","The library offered one room for a neighborhood workshop.");
  venue.status="Done";
  decision.status="Done";
  decision.notes="The library confirmed a limit of 20 people per session.";
  event.needs=["venue","limit"];
  event.name="Host the first workshop";
  plan.objective="Reach 40 neighbors in two smaller groups.";
  plan.strategy="Repeat the workshop on a weekday evening for people who work on Saturdays.";
  plan.target="40 registrations across both sessions";
  plan.tasks.push(task("evening","Host the evening workshop","Workshops","20",["limit"]));
  await checkpoint(1,"Add an evening session","Neighbors requested a weekday option. The room holds 20 people.");
  const prior=await db.prepare("SELECT slug,document,revision FROM projects WHERE slug=?").bind(slug).first();
  plan.target="40 registrations and a waitlist for the next workshop";
  plan.tasks.push(task("waitlist","Review the waitlist","Workshops","21",["evening"]));
  const revision=crypto.randomUUID(),document=JSON.stringify(validatePlan(plan));
  const versions=await checkpointBatch(db,actor.email,prior,document,revision,"Workspace MCP");
  await db.batch([
    db.prepare("UPDATE projects SET document=?,revision=?,edited_by=?,edited_at=? WHERE slug=? AND revision=?"+versions.sql)
      .bind(document,revision,actor.sub,new Date().toISOString(),slug,prior.revision,...versions.values),
    ...versions.statements
  ]);
  const proposed=await proposeMilestone(db,actor,{slug},{revision,expectedVersion:3,label:"Open a waitlist",
    reason:"Both sessions are filling up. The waitlist gives us a way to plan a third workshop."},
    {key:"version-meta:suggest:sample",fingerprint:"sample"},{sql:"",values:[]});
  if(!proposed.proposed)throw Error("Sample milestone was not proposed.");
}
