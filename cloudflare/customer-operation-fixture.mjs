import {readFileSync} from "node:fs";
import {fixture,issuer,owner} from "./mcp-fixture.mjs";
import {workerBundle} from "./bundle.mjs";
import {createPlan} from "../src/plan.mjs";

export const slug="w-"+"a".repeat(64),path="/workspace/plans/"+slug;
const statements=file=>readFileSync(new URL(file+".sql",import.meta.url),"utf8").trim().split(/;\n\n/);

// Import overlapping identities before installing the immutable ID triggers.
async function seed(db,route,id,revision){
  for(const file of ["schema","workspace","activity"])
    for(const sql of statements(file))await db.prepare(sql).run();
  const plan=createPlan(route.name,"2027-01","role","Avery");
  plan.strategy="private notes outside the workflow view";
  plan.team[0].role="Private owner background";
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active,edited_by,edited_at) VALUES(?,'rudi-online',?,?,1,'user',datetime('now'))")
    .bind(slug,revision,JSON.stringify(plan)).run();
  const manager=statements("manager");
  await db.prepare(manager.shift()).run();
  await db.prepare("INSERT INTO plan_ids(project,plan_uuid) VALUES(?,?)").bind(slug,id).run();
  for(const sql of [...manager,...statements("directory")])await db.prepare(sql).run();
  await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
  if(route.id)await db.prepare("INSERT INTO workspace_owners VALUES(?,?,?,?,1,1,?)")
    .bind(route.id,issuer,"user",owner,crypto.randomUUID()).run();
  await db.prepare("INSERT INTO project_signin_links VALUES(?,?,?,?)").bind(slug,owner,"Avery","verified").run();
}

export async function customerOperations(t){
  const routes=["A","B"].map(k=>({id:crypto.randomUUID(),name:"Desk "+k,binding:"ORG_"+k,
    origin:"https://ops-"+k.toLowerCase()+".learnrudi.com"}));
  const script=await workerBundle();
  const workers=routes.map(route=>({name:route.binding,script,routes:[route.origin+"/*"],
    d1Databases:[route.binding+"_DB"],r2Buckets:[route.binding+"_FILES"],
    bindings:{HOST:new URL(route.origin).host,ACCESS_ISSUER:issuer,OPERATIONS_AUD:route.id,
      CUSTOMER_OPERATIONS:"v1",MCP_WORKSPACES:JSON.stringify([route])}}));
  const f=await fixture(t,"owner",{MCP_WORKSPACES:JSON.stringify(routes)},workers);
  const id=crypto.randomUUID(),revision=crypto.randomUUID();
  const stores=[];
  for(const route of routes){
    const {binding,id:organization,origin}=route;
    const db=await f.mf.getD1Database(binding+"_DB"),bucket=await f.mf.getR2Bucket(binding+"_FILES");
    await seed(db,route,id,revision);
    const send=async(body,{url=origin,from=origin,endpoint=path+(body?"/workflows":""),email=owner,
      claims={},type="application/json"}={})=>{
      const jwt=await f.token(email,{aud:[organization],...claims});
      const headers={"Cf-Access-Jwt-Assertion":jwt,Origin:from,"Content-Type":type};
      return f.mf.dispatchFetch(url+endpoint,{headers,...(body?{method:"POST",body:JSON.stringify(body)}:{})});
    };
    const tick=async()=> (await f.mf.getWorker(binding)).scheduled({cron:"* * * * *"});
    stores.push({db,bucket,send,origin,organization,id,revision,tick});
  }
  // Use identical IDs, sign-in, slug and revision in the base and both customers.
  async function base(activity){
    const db=await f.mf.getD1Database("DB");
    await seed(db,{name:"Base desk"},id,revision);
    if(activity){
      for(const sql of statements("agent-activity"))await db.prepare(sql).run();
      await db.prepare("INSERT INTO agent_pilots VALUES(?,?,1)").bind(owner,slug).run();
    }
    return db;
  }
  return {stores,base,client:()=>f.client(owner)};
}
