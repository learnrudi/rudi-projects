import assert from "node:assert/strict";
import test from "node:test";
import {analytics,stages} from "../../src/plan.mjs";
import {tools as local} from "../../src/mcp.mjs";
import {identityFixture} from "../identity-fixture.mjs";

const organization="rudi";
const request=()=>({requestId:crypto.randomUUID()});
const contact={name:"Avery",company:"Example",wave:"June",email:"avery@example.org",notes:"Private contact",owner:"Lee"};

async function example(t,type="campaign"){
  const {client,db,route}=await identityFixture(t,true);
  const a=await client(),b=await client();
  const created=await a.read("initiatives_create",{organization,...request(),type,name:"Example",month:"2027-06",
    capabilities:["deliverables","outreach"],supervisor:"Lee"});
  const ref={organization,id:created.id};
  const stored=()=>db.prepare("SELECT revision,document FROM projects").first();
  const plan=async()=>JSON.parse((await stored()).document);
  const replace=value=>db.prepare("UPDATE projects SET document=?,revision=?").bind(JSON.stringify(value),crypto.randomUUID()).run();
  const input=async patch=>({...ref,...request(),revision:(await stored()).revision,...patch});
  const deny=async(name,args)=>assert.ok((await b.call(name,args)).isError,name);
  async function save(name,patch){
    const args=await input(patch),before=await stored();
    const check=await a.read(name,{...args,preview:true});
    assert.ok(check.preview&&check.revision===before.revision);
    assert.deepEqual(await stored(),before);
    const result=await a.read(name,args);
    assert.ok(result.recordId&&!result.duplicate&&result.appliedRevision!==before.revision);
    assert.deepEqual(await b.read(name,args),{...result,duplicate:true});
    await deny(name,{...args,...request()});
    assert.equal((await stored()).revision,result.appliedRevision);
    return {args,id:result.recordId};
  }
  return {ref,a,b,db,route,save,stored,plan,replace,input,deny};
}

test("RUDI Owner exposes all preferred local commands and matches analytics across clients",async t=>{
  const {ref,a,b,db,save,plan,replace,deny,input}=await example(t);
  const hosted=new Map((await a.sdk.listTools()).tools.map(tool=>[tool.name,tool]));
  for(const tool of local.filter(tool=>!tool.name.startsWith("projects_"))){
    const remote=hosted.get(tool.name);
    assert.ok(remote,tool.name);
    if(!tool.name.startsWith("outreach_")&&tool.name!=="initiatives_analytics")continue;
    const fields=remote.inputSchema.properties;
    for(const [key,spec] of Object.entries(tool.inputSchema.properties)){
      assert.ok(fields[key],key);
      if(spec.properties)assert.deepEqual(Object.keys(fields[key].properties).sort(),Object.keys(spec.properties).sort());
    }
    assert.equal(remote.annotations.readOnlyHint,tool.annotations.readOnlyHint);
  }
  const original=await plan();
  await replace({...original,future:"keep",library:{folders:[],items:[{id:"copy",title:"Copy",filename:"file.pdf",digest:"a".repeat(64)}]}});
  await a.read("tasks_save",await input({task:{name:"Review",start:"2027-06-01",status:"Done",review:"error"}}));
  await a.read("deliverables_save",await input({deliverable:{name:"Brief",status:"In review"}}));
  const {id:prospectId,args}=await save("outreach_prospect",{prospect:contact});
  await deny("outreach_prospect",{...args,prospect:{...contact,name:"Other"}});
  await save("outreach_prospect",{prospect:{id:prospectId,priority:"91.5"}});
  const {id}=await save("outreach_sequence",{sequence:{name:"First",prospectId,connection:"Private draft"}});
  await save("outreach_sequence",{sequence:{id,followup:"Follow up"}});
  await save("outreach_move",{prospectId,stage:"Replied",followUp:"2027-06-05",nextAction:"Review"});
  const second=await save("outreach_prospect",{prospect:{name:"Casey",company:"example",wave:"July"}});
  const page=await b.read("outreach_pipeline",{...ref,limit:1});
  assert.equal(page.nextOffset,1);
  assert.equal(page.stageCounts.Replied,1);
  assert.equal(page.stageCounts[stages[0]],1);
  assert.equal((await b.read("outreach_pipeline",{...ref,offset:1})).items[0].id,second.id);
  const first=await b.read("outreach_prospects",{...ref,wave:"June",query:"avery",stage:"Replied"});
  const drafts=await b.read("outreach_sequences",{...ref,prospectId,query:"Example"});
  assert.equal(first.items[0].id,prospectId);
  assert.equal(drafts.items[0].id,id);
  assert.doesNotMatch(JSON.stringify([page,first,drafts]),/Private|avery@|Follow up/);
  const person=(await b.read("outreach_prospects",{...ref,recordId:prospectId})).items[0];
  assert.equal(person.email,contact.email);
  assert.equal(person.priority,"91.5");
  assert.equal((await b.read("outreach_sequences",{...ref,recordId:id})).items[0].followup,"Follow up");
  const current=await plan();
  assert.equal(current.prospects[0].history.length,1);
  assert.equal(current.future,"keep");
  assert.equal(current.library.items[0].digest,"a".repeat(64));
  const stats=await b.read("initiatives_analytics",ref);
  assert.deepEqual(stats,{...ref,revision:first.revision,...analytics(current)});
  assert.deepEqual(stats.quality,{completed:1,reviewed:1,errors:1,rate:100});
  assert.equal(stats.companies,1);
  assert.equal(stats.withDrafts,1);
  const receipt=await b.read("outreach_prospect",args);
  assert.ok(receipt.duplicate&&receipt.recordId===prospectId&&receipt.revision===stats.revision);
  const log=await db.prepare("SELECT details FROM plan_activity WHERE details->>'$.action' LIKE 'outreach_%'").all();
  assert.equal(log.results.length,6);
  assert.doesNotMatch(JSON.stringify(log.results),/Private|avery@|Follow up|Avery/);
});

test("RUDI analytics omit hidden groups and revoked views block reads, edits and receipt replay",async t=>{
  const {ref,a,b,db,route,save,plan,replace,input,deny}=await example(t,"project");
  const {id:prospectId,args}=await save("outreach_prospect",{prospect:contact});
  const draft=await save("outreach_sequence",{sequence:{name:"Note",prospectId,email:"Private"}});
  const current=await plan();
  const hide=(...keys)=>replace({...current,tabs:current.tabs.map(tab=>keys.includes(tab.id)?{...tab,visible:false}:tab)});
  const stats=()=>b.read("initiatives_analytics",ref);
  for(const org of [undefined,route.id,crypto.randomUUID()]){
    await deny("outreach_prospects",{...ref,organization:org});
    await deny("outreach_prospect",{...args,organization:org});
    await deny("initiatives_analytics",{...ref,organization:org});
  }
  await hide("prospects","pipeline","deliverables");
  await deny("outreach_prospect",args);
  await deny("outreach_prospects",ref);
  await deny("outreach_move",await input({prospectId,stage:"Won"}));
  await deny("outreach_sequences",{...ref,prospectId});
  assert.equal((await b.read("outreach_sequences",{...ref,query:"Example"})).total,0);
  assert.equal((await b.read("outreach_sequences",{...ref,recordId:draft.id})).items[0].prospectId,undefined);
  const partial=await stats();
  assert.equal(partial.sequences,1);
  for(const key of ["stages","prospects","companies","waves","withDrafts","states","total"])assert.ok(!(key in partial));
  await hide("sequences","pipeline");
  const visible=await stats();
  assert.equal(visible.prospects,1);
  for(const key of ["stages","sequences","withDrafts"])assert.ok(!(key in visible));
  await deny("outreach_sequence",draft.args);
  await deny("outreach_pipeline",ref);
  await deny("outreach_prospect",await input({prospect:{id:prospectId,stage:"Won"}}));
  await hide("analytics");
  await deny("initiatives_analytics",ref);
  await replace(current);
  await a.read("initiatives_update",await input({capabilities:["deliverables"]}));
  assert.equal((await stats()).prospects,undefined);
  await deny("outreach_prospect",args);
  await deny("outreach_sequences",ref);
  await replace(current);
  await db.prepare("UPDATE members SET role='viewer'").run();
  await deny("initiatives_analytics",ref);
  await deny("outreach_pipeline",ref);
  await deny("outreach_prospect",args);
  await deny("outreach_sequence",await input({sequence:{id:draft.id,name:"No"}}));
  assert.deepEqual(await plan(),current);
});

test("RUDI outreach rejects invalid fields, broken references and failed activity receipts atomically",async t=>{
  const {db,stored,input,deny}=await example(t,"operation");
  const before=await stored();
  for(const patch of [{priority:"101"},{owner:"Unknown"},{followUp:"2027-02-30"},{email:"bad"},
    {profile:"https://user:pass@example.org"},{stage:"Invalid"},{id:"other"},{send:true}])
    await deny("outreach_prospect",await input({prospect:{...contact,...patch}}));
  for(const sequence of [{name:"Empty"},{name:"Draft",prospectId:"other",email:"Hi"},{name:"Draft",email:"Hi",send:true}])
    await deny("outreach_sequence",await input({sequence}));
  await deny("outreach_move",await input({prospectId:"missing",stage:"Replied"}));
  await db.prepare("CREATE TRIGGER refuse_outreach BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test'); END").run();
  await deny("outreach_prospect",await input({prospect:contact}));
  assert.deepEqual(await stored(),before);
});
