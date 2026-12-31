import {separateTeam,fixture,owner} from './workspace-fixture.mjs';
import {examplePlans} from '../scripts/examples.mjs';
import {decompose,storeFiles} from './storage.mjs';
import {createInterface} from 'node:readline';
const alternate=process.argv.includes("--switch")?"second@learnrudi.com":undefined;
const test=await fixture(()=>({
  version:1,repo:"Example/Project",repoId:1234,branch:"main",merges:[]
}),{alternate,manager:true,shared:"guests",mail:["jordan@client.example"]});
for(const [slug,name] of [["building-rudi-projects","Building RUDI Projects"],["launch-verification","Launch verification"]]){
 const [project]=examplePlans();
 project.team.find(m=>m.type==="human").access={role:"owner",tabs:{}};
 const {document,files}=await decompose({...project,name},slug);
 await storeFiles(test.bucket,files);
 await test.db.prepare("INSERT INTO projects(slug,client,revision,document,active,edited_at) VALUES(?,'rudi','r',?,1,'2026-12-19T12:00:00Z')")
   .bind(slug,document).run();
 await test.db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
}
await test.db.prepare("INSERT INTO plan_sources(plan_id,source) SELECT plan_id,'chat:pilot' FROM plan_ids WHERE project='building-rudi-projects'").run();
if(process.argv.includes("--files"))await test.db.prepare("INSERT INTO library_delivery VALUES(1,'local')").run();
if(process.argv.includes("--directory")){
  const {createPlan}=await import("../src/plan.mjs");
  const plan=createPlan("Directory test","2027-01");
  plan.team=[];
  await test.db.prepare("INSERT INTO workspace_unit_settings VALUES(?,1,?)").bind(owner,crypto.randomUUID()).run();
  const unit=crypto.randomUUID();
  await test.db.prepare("INSERT INTO workspace_units VALUES(?,?,'Studio','studio',1)").bind(unit,owner).run();
  await test.db.prepare("INSERT INTO workspace_unit_plans VALUES(?,'launch-verification',?,1)").bind(owner,unit).run();
  await test.send("/workspace/api",owner,{action:"save",plan});
}
if(process.argv.includes("--codex")){
  for(const plan of examplePlans())await test.send("/workspace/api",owner,{action:"save",plan,teamChoices:separateTeam(plan)});
  await test.db.prepare("INSERT INTO plan_sources SELECT plan_id,'codex:example',1 FROM plan_ids").run();
}
// The bridge only serves a synthetic Miniflare instance. Exercise the same
// setup service and approval version that the separate Owner Worker uses.
if(process.argv.includes("--workforce")){
  const {workforce}=await import("./remote-mcp/workforce.mjs");
  const {proposal}=await import("./remote-mcp/workforce-schema.mjs");
  const draft=proposal.parse({enableUnits:true,selected:["desk","launch"],profiles:[
    {key:"lead",type:"human",name:"Riley"},{key:"analyst",type:"agent",name:"Market analyst"}],
    initiatives:[
      {key:"desk",unit:"Acquisitions",name:"Screen properties",month:"2027-01",type:"operation",supervisor:"lead",
       members:[{profile:"analyst",supervisor:"lead",role:"Review zoning"}],
       workflows:[{definition:{name:"Address screening",trigger:"New property",inputLabel:"Address",steps:[
         {key:"check",name:"Check zoning",instruction:"Check the parcel",assignee:"Market analyst",output:"Zoning brief"}]}}]},
      {key:"launch",unit:"Acquisitions",name:"Prepare intake",month:"2027-01",type:"project",supervisor:"lead",supports:["desk"],
       tasks:[{key:"form",name:"Review intake form",start:"2027-01-07",assignee:"Riley"}],
       documents:[{key:"template",title:"Intake template",url:"https://example.org/intake",tasks:["form"]}],
       deliverables:[{key:"brief",name:"Launch checklist",owner:"Riley"}]}]});
  const setup=(name,args)=>workforce({DB:test.db,FILES:test.bucket},{email:owner,sub:"fixture"},name,args);
  const preview=await setup("workforce_preview",{proposal:draft});
  if(preview.error)throw Error(preview.error);
  const receipt=await setup("workforce_apply",{proposal:draft,reviewVersion:preview.reviewVersion,requestId:crypto.randomUUID()});
  if(receipt.error)throw Error(receipt.error);
  console.log(JSON.stringify(receipt.items.map(item=>item.url)));
}
if(process.argv.includes("--activity")){
  const {seed}=await import("./stage-data.mjs");
  const {logActivity}=await import("./agent-store.mjs");
  const db=test.db;
  await seed((sql,params)=>db.prepare(sql).bind(...params).run());
  await db.prepare("INSERT INTO agent_pilots SELECT ?,slug,1 FROM projects WHERE client='rudi-online'").bind(owner).run();
  await db.prepare("INSERT INTO workspace_profiles VALUES(?,?,'Robin Example','','',1)").bind("https://example.cloudflareaccess.com",owner).run();
  const id=await db.prepare("SELECT plan_uuid FROM plan_ids WHERE project LIKE 'w-%' LIMIT 1").first("plan_uuid");
  for(const [key,kind] of [["alpha","progress"],["bravo","blocker"],["charlie","suggestion"]]){
    const event={eventId:"event-"+key,source:"Codex",summary:"Export changed locally. Verification pending.",
      kind,outcomeId:kind==="suggestion"?"new-work":"export-001",occurredAt:Math.floor(Date.now()/1000)};
    const result=await logActivity(db,{email:owner,sub:"sample"},{id:kind==="suggestion"?id:undefined,event});
    if(result.error)throw Error(result.error);
  }
}
let portal;
if(process.argv.includes("--switch")){
 const {portalFixture}=await import("./portal-fixture.mjs");
 const {recordMembership}=await import("./workspace-registration.mjs");
 portal=await portalFixture({alternate,mail:false});
 await portal.db.prepare(`INSERT INTO projects(slug,client,revision,document,active)
   SELECT 'training',client,'v2',json_set(document,'$.name','Private training'),1 FROM projects WHERE slug=?`)
   .bind(portal.slug).run();
 await portal.db.prepare("INSERT INTO members VALUES('training',?,'owner',1)").bind(owner).run();
 const run=async(sql,params)=>(await test.db.prepare(sql).bind(...params).all()).results;
 await recordMembership(run,{email:owner,issuer:"https://example.cloudflareaccess.com"},
   {name:"Example Studio",host:new URL(portal.origin).hostname,slug:portal.slug,portfolio:1},true);
}
if(process.argv.includes("--signal-ready"))console.log("ready");
for await (const line of createInterface({input:process.stdin})){
 const {path,email,body,origin,public:isPublic,upload,site}=JSON.parse(line);
 const audience=path.startsWith("/projects/")?"pilot":path.startsWith("/shared/")?"guests":"online";
 const r=portal&&site===portal.origin?await portal.send(path,email,body):
   isPublic?await test.visit(path,body,origin):await test.send(path,email,upload?Buffer.from(body,"base64"):body,origin,audience,upload,undefined,site);
 const payload=r.headers.has("content-disposition")?{binary:Buffer.from(await r.arrayBuffer()).toString("base64")}:{body:await r.text()};
 console.log(JSON.stringify({status:r.status,headers:Object.fromEntries(r.headers),...payload}));
}
await portal?.dispose();
await test.dispose();
