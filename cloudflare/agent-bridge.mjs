// Disposable end-to-end test. Never opens a network listener or a real workspace.
import {createInterface} from "node:readline";
import {identityFixture} from "./identity-fixture.mjs";
import {owner} from "./mcp-fixture.mjs";
import delivery from "./agent-delivery.mjs";
import {digest} from "./agent-store.mjs";
const close=[];
const {db,client,mf}=await identityFixture({after:fn=>close.unshift(fn)});
const env={ACTIVITY_HOST:"activity.invalid",WORKSPACE_OWNER:owner,DB:db,FILES:await mf.getR2Bucket("FILES")};
const manager=await client();
const organization="rudi";
const {id,revision}=await manager.read("initiatives_create",{organization,name:"Pilot fixture",requestId:"pilot-fixture",
  type:"project",month:"2027-01",supervisor:"Robin"});
const slug=await db.prepare("SELECT project FROM plan_ids WHERE plan_uuid=?").bind(id).first("project");
await db.prepare("INSERT INTO agent_pilots VALUES(?,?,1)").bind(owner,slug).run();
const keys=new Map();
for(const device of ["sender","second-mac","reviewer"]){
  const token=await digest(crypto.randomUUID());
  keys.set(device,token);
  const role=device==="reviewer"?"reviewer":"sender";
  await db.prepare("INSERT INTO agent_devices VALUES(?,?,?,?,?,1)").bind(device,owner,slug,await digest(token),role).run();
}
console.log(JSON.stringify({id}));
try{
  for await(const line of createInterface({input:process.stdin})){
    const {role,input}=JSON.parse(line);
    if(role==="inspect"){
      const reader=await client(owner,"another-host");
      const page=await reader.read("activity_list",{id,organization});
      const plan=await reader.read("initiatives_read",{id,organization});
      const tasks=await reader.read("tasks_list",{id,organization});
      console.log(JSON.stringify({events:page.items.length,outcomes:new Set(page.items.map(r=>r.event.outcomeId)).size,
        sources:page.items.map(r=>r.event.source).sort(),unchanged:plan.revision===revision,tasks:tasks.total,
        coverage:await db.prepare("SELECT count(*) n FROM agent_events WHERE state='coverage'").first("n")}));
      continue;
    }
    const body=JSON.stringify({organization,...input});
    const headers={"Content-Type":"application/json","Content-Length":String(Buffer.byteLength(body)),
      Authorization:"Bearer "+keys.get(role)};
    const response=await delivery.fetch(new Request("https://activity.invalid/v1/events",{method:"POST",headers,body}),env);
    console.log(JSON.stringify([response.status,await response.json()]));
  }
}finally{
  for(const fn of close)await fn();
}
