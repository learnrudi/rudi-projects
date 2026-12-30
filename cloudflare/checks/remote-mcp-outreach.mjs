import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {encodePlan} from "../../src/plan.mjs";
import {newPlan} from "../../src/initiative-actions.mjs";
import {fixture,owner,issuer,viewer} from "../mcp-fixture.mjs";
import {holdKey} from "../recovery-gate.mjs";
import {migrateRelationships,readRelationshipSchema} from "../relationships-schema.mjs";
import {campaignSchema} from "../remote-mcp/outreach-schema.mjs";
import {campaignBindings,enrollment,transition,inspectEnrollment} from "../remote-mcp/outreach-deploy.mjs";
import {reviewedBuild} from "../remote-mcp/owner-release.mjs";

const target={client:"sample-studio",host:"sample-studio.learnrudi.com",slug:"outreach",owner,issuer,
  name:"Sample Studio",generation:"sample-identity",audience:"remote"};
const person={name:"Sam Example",company:"Sample",email:"sample@example.org",notes:"private memo",wave:"B"};
const deny=async(a,name,args)=>assert.ok((await a.call(name,args)).isError,name);

async function setup(t,write=true){
  const id=crypto.randomUUID(),organization=crypto.randomUUID();
  const route={...target,organization,id};
  const f=await fixture(t,"owner",{MCP_OUTREACH:JSON.stringify(route),MCP_GENERATION:target.generation,
    ...(write?{MCP_OUTREACH_WRITER:organization+"/"+id}:{})});
  const db=await f.mf.getD1Database("OUTREACH_DB");
  const run=async(sql,params=[])=>{
    const s=db.prepare(sql);
    return (await (params.length?s.bind(...params):s).all()).results;
  };
  const schema=readFileSync(new URL("../schema.sql",import.meta.url),"utf8");
  for(const sql of schema.trim().split(/;\n\n/))await run(sql);
  const plan=newPlan({name:"Sample campaign",type:"campaign",month:"2027-01",capabilities:["outreach"]});
  plan.library={folders:[],items:[{id:"kept",filename:"sample.txt",title:"Sample",digest:"a".repeat(64)}]};
  for(const slug of [target.slug,"other"]){
    await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'rev',?,1)",[slug,target.client,JSON.stringify(plan)]);
    await run("INSERT INTO members VALUES(?,?,?,1)",[slug,owner,"owner"]);
  }
  const initial=await campaignSchema(run,target);
  assert.ok(initial.pending.length);
  assert.deepEqual(await campaignSchema(run,target),initial);
  // Provision the fixture before selecting its existing IDs. Do not seed unrelated campaigns.
  const seed=(sql,params)=>{
    if(sql.startsWith("INSERT INTO client_workspace_identity"))return run(sql,[target.client,organization]);
    if(sql.startsWith("INSERT INTO plan_ids("))return run("INSERT INTO plan_ids(project,plan_uuid) VALUES(?,?)",[target.slug,id]);
    return run(sql,params);
  };
  const ready=await campaignSchema(seed,target,true);
  assert.deepEqual(ready.pending,[]);
  assert.deepEqual(await campaignSchema(run,target,true),ready);
  assert.equal((await run("SELECT * FROM plan_ids")).length,1);
  await assert.rejects(campaignSchema(run,{...target,client:"another"}));
  assert.equal(ready.id,id);
  assert.equal(ready.organization,organization);
  await assert.rejects(run("UPDATE plan_ids SET plan_uuid=?",[crypto.randomUUID()]));
  const readWeb=async()=>JSON.parse((await run("SELECT document FROM projects WHERE slug=?",[target.slug]))[0].document);
  return {id,organization,run,readWeb,a:await f.client(owner),f,ref:{id,organization,revision:"rev"}};
}

test("owner SDK edits the web campaign, previews, paginates, reads back, and safely retries without sending",async t=>{
  const {organization,id,a,readWeb,run,ref}=await setup(t);
  const {tools}=await a.sdk.listTools();
  const outreach=tools.filter(tool=>tool.name.startsWith("outreach_"));
  assert.equal(outreach.length,6);
  assert.equal(outreach.filter(x=>x.annotations.readOnlyHint).length,3);
  const directory=await a.read("workspace_organizations");
  assert.equal(directory.organizations.at(-1).id,organization);
  const ctx=await a.read("workspace_switch",{organization});
  assert.deepEqual(ctx.writes,["outreach_prospect","outreach_sequence","outreach_move"]);
  await deny(a,"initiatives_analytics",{organization,id});
  assert.equal(ctx.campaignId,id);
  assert.equal((await a.read("initiatives_list",{organization})).items.length,1);
  assert.equal((await a.read("initiatives_read",{organization,id})).type,"campaign");
  const create={...ref,requestId:"create-sample",prospect:person};
  const original=await readWeb();
  assert.ok((await a.read("outreach_prospect",{...create,preview:true})).preview);
  assert.deepEqual(await readWeb(),original);
  const first=await a.read("outreach_prospect",create);
  assert.equal((await a.read("outreach_prospect",create)).duplicate,true);
  await deny(a,"outreach_prospect",{...create,prospect:{...person,name:"Changed"}});
  await deny(a,"outreach_prospect",{...create,requestId:"stale-request"});
  const prospectId=first.recordId;
  const prospect={id:prospectId,role:"Lead",priority:"90"};
  const updated=await a.read("outreach_prospect",{...ref,revision:first.revision,requestId:"patch-person",prospect});
  const sequence={name:"Intro",prospectId,connection:"Draft message"};
  const draft=await a.read("outreach_sequence",{...ref,revision:updated.revision,requestId:"first-draft",sequence});
  const revision=(await a.read("outreach_sequence",{...ref,revision:draft.revision,requestId:"draft-edit",
    sequence:{id:draft.recordId,followup:"Second draft"}})).revision;
  const move={organization,id,revision,requestId:"move-sample",prospectId,stage:"Replied",nextAction:"Review",followUp:"2027-01-04"};
  const moved=await a.read("outreach_move",move);
  assert.equal((await a.read("outreach_move",move)).appliedRevision,moved.revision);
  const second=await a.read("outreach_prospect",{...ref,revision:moved.revision,requestId:"second-person",prospect:{name:"Lee",company:"New"}});
  const pipeline=await a.read("outreach_pipeline",{organization,id,limit:1});
  assert.equal(pipeline.nextOffset,1);
  assert.equal(pipeline.stageCounts.Replied,1);
  assert.equal((await a.read("outreach_pipeline",{organization,id,offset:1})).items[0].id,second.recordId);
  const people=await a.read("outreach_prospects",{organization,id,wave:"B",stage:"Replied",query:"Sample"});
  assert.equal(people.total,1);
  assert.equal(people.items[0].email,undefined);
  assert.equal((await a.read("outreach_prospects",{organization,id,recordId:prospectId})).items[0].email,person.email);
  const drafts=await a.read("outreach_sequences",{organization,id,prospectId});
  assert.equal(drafts.items[0].connection,undefined);
  assert.equal((await a.read("outreach_sequences",{organization,id,recordId:draft.recordId})).items[0].followup,"Second draft");
  const web=await readWeb();
  assert.equal(web.prospects[0].history.length,1);
  assert.equal(web.prospects[0].stage,"Replied");
  assert.equal(web.prospects[0].followUp,"2027-01-04");
  assert.equal(web.sequences[0].connection,sequence.connection);
  assert.deepEqual(web.library,original.library);
  const baseline=JSON.parse(encodePlan(web,second.revision,true));
  assert.equal(baseline.edition,second.revision);
  assert.equal(baseline.plan.sequences[0].prospectId,prospectId);
  assert.equal(baseline.plan.prospects[0].stage,"Replied");
  assert.equal((await run("SELECT revision FROM projects WHERE slug='other'"))[0].revision,"rev");
  const audit=await run("SELECT details FROM plan_activity");
  assert.equal(audit.length,6);
  assert.doesNotMatch(JSON.stringify(audit),/private memo|Draft message|sample@example|Sam Example/);
  await run("UPDATE members SET enabled=0 WHERE project=?",[target.slug]);
  await deny(a,"outreach_move",move);
  await deny(a,"outreach_pipeline",{organization,id});
});

test("a disabled Relationships install preserves the enrolled campaign and adds no MCP grants",async t=>{
  const {a,readWeb,ref,organization,id,f,run}=await setup(t);
  const db=await f.mf.getD1Database("OUTREACH_DB");
  const original=await readWeb();
  const tools=async()=>(await a.sdk.listTools()).tools.map(tool=>tool.name);
  const previous=await tools();
  const context=await a.read("workspace_context",{organization});
  const installed=await migrateRelationships(db,organization,target.client);
  assert.equal(installed.enabled,false);
  assert.deepEqual(await readWeb(),original);
  assert.deepEqual(await tools(),previous);
  assert.deepEqual((await a.read("workspace_context",{organization})).writes,context.writes);
  const request={...ref,requestId:"preserved-edit",prospect:person};
  await a.read("outreach_prospect",request);
  assert.equal((await a.read("outreach_prospects",{organization,id})).total,1);
  assert.equal((await a.read("outreach_prospect",request)).duplicate,true);
  await run("UPDATE members SET enabled=0 WHERE project=?",[target.slug]);
  await deny(a,"outreach_prospects",{organization,id});
  await deny(a,"outreach_prospect",request);
  assert.deepEqual(await readRelationshipSchema(db,organization,target.client),installed);
  assert.deepEqual(await run("SELECT * FROM relationship_receipts"),[]);
});

test("reader cannot write and an owner cannot use another organization, campaign or tool",async t=>{
  const {a,ref,organization,id,f}=await setup(t,false);
  assert.deepEqual((await a.read("workspace_context",{organization})).writes,[]);
  assert.equal((await a.read("outreach_prospects",{organization,id})).total,0);
  await deny(a,"outreach_prospect",{...ref,requestId:"denied-owner",prospect:person});
  await deny(a,"outreach_prospects",{organization:"rudi",id});
  await deny(a,"outreach_prospects",{organization:crypto.randomUUID(),id});
  await deny(a,"outreach_prospects",{organization,id:crypto.randomUUID()});
  await deny(a,"outreach_pipeline",{id});
  await deny(a,"tasks_list",{organization,id});
  assert.equal((await f.send(await f.token(viewer))).status,403);
});

test("invalid, hidden and disabled views, altered grants and recovery hold fail closed",async t=>{
  const {a,readWeb,ref,organization,id,f,run}=await setup(t);
  const create={...ref,requestId:"sample-edit",prospect:person};
  for(const patch of [{owner:"Unknown"},{stage:"Invalid"},{history:[]},{email:"bad"},{priority:"105"},
    {followUp:"2027-02-29"},{profile:"file:///invalid"},{company:""},{id:"absent"}])
    await deny(a,"outreach_prospect",{...create,prospect:{...person,...patch}});
  for(const sequence of [{name:"No message"},{name:"Draft",prospectId:"missing",connection:"Test"}])
    await deny(a,"outreach_sequence",{...ref,requestId:"bad-draft",sequence});
  const plan=await readWeb();
  plan.tabs=[{id:"pipeline",visible:false},{id:"prospects",visible:true},{id:"sequences",visible:false}];
  const replace=()=>run("UPDATE projects SET document=? WHERE slug=?",[JSON.stringify(plan),target.slug]);
  await replace();
  await deny(a,"outreach_pipeline",{organization,id});
  await deny(a,"outreach_sequences",{organization,id});
  await deny(a,"outreach_prospect",{...create,prospect:{...person,stage:"Replied"}});
  plan.capabilities=["deliverables"];
  await replace();
  await deny(a,"outreach_prospects",{organization,id});
  await deny(a,"outreach_prospect",create);
  await run("UPDATE members SET role='contributor'");
  await deny(a,"workspace_context",{organization});
  await run("UPDATE members SET role='owner'");
  await (await f.mf.getR2Bucket("OUTREACH_FILES")).put(holdKey,crypto.randomUUID());
  await assert.rejects(a.read("workspace_context",{organization}));
});

test("enrollment separates the verified reader, later writer and retained release",()=>{
  const bindings=[{name:"MCP_OWNER",text:owner},{name:"DB",id:"base"}];
  const input={client:target.name,owner,slug:target.slug,type:"campaign",access:"read",from:crypto.randomUUID(),previousBuild:reviewedBuild};
  const selected=enrollment(input,target.client,bindings);
  const state={companySubdomain:target.client,resourceStyle:"workspace",db:"sample"};
  const ids={organization:crypto.randomUUID(),id:crypto.randomUUID()};
  const reader=campaignBindings(bindings,selected,state,ids);
  assert.equal(reader[0].id,"sample");
  assert.equal(transition(input,bindings,reader,ids).additions.length,3);
  const writer=transition({...input,access:"write"},bindings,reader,ids);
  assert.deepEqual(writer.bindings,[...bindings,...reader]);
  assert.deepEqual(writer.additions.map(b=>b.name),["MCP_OUTREACH_WRITER"]);
  const live={id:input.from,bindings:[...bindings,{name:"MCP_BUILD",type:"plain_text",text:reviewedBuild}]};
  const inspect=()=>inspectEnrollment(live,bindings,selected,state,ids);
  assert.equal(inspect().access,"none");
  live.bindings.push(...reader);
  assert.equal(inspect().access,"read");
  live.bindings.push(...writer.additions);
  assert.equal(inspect().access,"write");
  live.bindings.push({name:"unexpected"});
  assert.throws(inspect);
  assert.throws(()=>enrollment(input,"another",bindings));
  assert.throws(()=>enrollment({...input,owner:viewer},target.client,bindings));
  assert.throws(()=>enrollment({...input,db:"supplied"},target.client,bindings));
  assert.throws(()=>campaignBindings(bindings,selected,{...state,db:"base"},ids));
});
