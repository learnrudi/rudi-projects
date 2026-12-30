import test from "node:test";
import assert from "node:assert/strict";
import {identityFixture} from "../identity-fixture.mjs";

const scope={organization:"rudi"};
const request=()=>({requestId:crypto.randomUUID()});

async function example(t){
  const {client,db,route}=await identityFixture(t,true);
  const a=await client(),b=await client();
  const create={...scope,...request(),name:"Brief",type:"project",month:"2027-04",supervisor:"Alex",
    connections:{connectors:"Example",sources:"Files"}};
  let {id,revision}=await a.read("initiatives_create",create);
  const ref={...scope,id};
  const stored=async()=>JSON.parse(await db.prepare("SELECT document FROM projects").first("document"));
  const replace=plan=>db.prepare("UPDATE projects SET document=?").bind(JSON.stringify(plan)).run();
  const deny=async(name,args)=>assert.ok((await b.call(name,args)).isError,name);
  const save=async(name,patch)=>{
    const args={...ref,...request(),revision,...patch};
    const before=await stored();
    const preview=await a.read(name,{...args,preview:true});
    assert.equal(preview.preview,true);
    assert.deepEqual(await stored(),before);
    const result=await a.read(name,args);
    assert.notEqual(result.revision,revision);
    assert.equal(result.appliedRevision,result.revision);
    assert.equal(result.duplicate,false);
    const replay=await b.read(name,args);
    assert.deepEqual(replay,{...result,duplicate:true});
    await deny(name,{...args,...request()});
    revision=result.revision;
    assert.equal((await b.read("initiatives_read",ref)).revision,revision);
    return result;
  };
  const {taskId}=await save("tasks_save",{task:{name:"Review",start:"2027-04-04"}});
  const input=()=>({...ref,revision,...request()});
  return {db,ref,read:b.read,save,deny,input,stored,replace,route,taskId};
}

test("Owner Library metadata, hosted files, attachment retries and scoped receipts",async t=>{
  const {db,ref,read,save,deny,input,stored,replace,route,taskId}=await example(t);
  const file={id:"sample",title:"Old",folder:"",filename:"sample.pdf",digest:"a".repeat(64),future:"keep"};
  await replace({...await stored(),future:true,library:{folders:["Research"],items:[file]}});
  const change=document=>save("documents_save",{document});
  const {documentId}=await change({title:"Reference",url:"https://example.org/private",type:"Article",folder:"Research"});
  const metadata=await read("documents_list",{...ref,recordId:documentId,query:"article"});
  assert.equal(metadata.items[0].folder,"Research");
  assert.doesNotMatch(JSON.stringify(metadata),/private|digest|filename/);
  const details=await read("initiatives_read",ref);
  assert.deepEqual(details.folders,["Research"]);
  const section=details.sections[0];
  assert.ok(section);
  await change({id:documentId,section,title:"Revised",type:""});
  const item=(await read("documents_list",{...ref,query:section})).items[0];
  assert.equal(item.section,section);
  assert.equal(item.folder,"");
  assert.ok(!item.type);
  await change({id:documentId,folder:"Research"});
  await change({id:"sample",title:"Retitled"});
  assert.deepEqual((await stored()).library.items[0],{...file,title:"Retitled"});
  assert.equal((await stored()).future,true);
  const attachment={documentId,taskId,operation:"link"};
  await save("tasks_document",attachment);
  const same=await read("tasks_document",{...input(),...attachment});
  assert.equal(same.unchanged,true);
  assert.equal(same.revision,input().revision);
  assert.equal((await read("documents_list",{...ref,taskId})).total,1);
  await save("tasks_document",{...attachment,operation:"unlink"});
  assert.equal((await read("documents_list",{...ref,taskId})).total,0);
  assert.equal((await read("documents_list",{...ref,recordId:documentId})).total,1);
  for(const document of [{title:"No",url:"http://example.org"},{id:"unknown",title:"No"},
    {id:documentId,folder:"Missing"},{id:"sample",url:"https://example.org"},{id:documentId,folder:"",section}])
    await deny("documents_save",{...input(),document});
  await deny("documents_save",{...input(),filename:"file.txt",text:"no"});
  await deny("documents_save",{...input(),document:{id:documentId,title:"Mixed"},text:"no"});
  await deny("documents_save",{...input(),document:{id:documentId,title:"No"},organization:route.id});
  await deny("tasks_document",{...input(),...attachment,taskId:"unknown"});
  await deny("tasks_document",{...input(),...attachment,documentId:"unknown"});
  const history=await db.prepare("SELECT details FROM plan_activity").all();
  assert.doesNotMatch(JSON.stringify(history.results),/sample.pdf|example.org|Retitled|Research/);
});

test("Owner deliverables, Overview links and source labels update only the selected record",async t=>{
  const {ref,save,read,input,deny,stored,replace}=await example(t);
  const labels=async()=>(await read("initiatives_connections",ref)).connections;
  assert.deepEqual(await labels(),{connectors:"Example",sources:"Files"});
  await save("initiatives_update",{connections:{sources:"Reports"}});
  assert.deepEqual(await labels(),{connectors:"Example",sources:"Reports"});
  await save("initiatives_update",{connections:{sources:"",connectors:""}});
  assert.deepEqual(await labels(),{connectors:"",sources:""});
  const {deliverableId:id}=await save("deliverables_save",{deliverable:{name:"Report",owner:"Alex",due:"2027-04-10",criteria:"Checked"}});
  await save("deliverables_save",{deliverable:{id,status:"In review",link:"https://example.org/output",notes:"Draft"}});
  await save("deliverables_save",{deliverable:{name:"Other"}});
  const page=await read("deliverables_list",{...ref,limit:1,offset:1});
  assert.equal(page.total,2);
  assert.equal(page.items[0].name,"Other");
  const found=await read("deliverables_list",{...ref,status:"In review",query:"draft",recordId:id});
  assert.equal(found.items[0].criteria,"Checked");
  assert.equal(found.items[0].owner,"Alex");
  const inbox=await read("teams_inbox",{...ref,name:"Alex"});
  assert.deepEqual(inbox.owned,[{id,name:"Report"}]);
  for(const deliverable of [{id,owner:"Nobody"},{id,due:"2027-02-30"},{id:"missing",name:"Other"},
    {id,link:"https://name:pw@example.org"},{id,status:"Done"}])await deny("deliverables_save",{...input(),deliverable});
  const link={title:"Home",url:"https://example.org"};
  await save("initiatives_link",{link});
  const {linkId}=await save("initiatives_link",{link:{...link,title:"Second"}});
  await save("initiatives_link",{link:{id:linkId,description:"First"}});
  await save("initiatives_link",{link:{id:linkId},operation:"move",position:0});
  const links=async()=>(await read("initiatives_read",{...ref,includeLinks:true})).links;
  assert.equal((await links())[0].description,"First");
  assert.equal((await read("initiatives_read",ref)).links,undefined);
  await deny("initiatives_link",{...input(),link:{...link,url:"javascript:void(0)"}});
  await deny("initiatives_link",{...input(),link:{id:linkId},operation:"move",position:5});
  await save("initiatives_link",{link:{id:linkId},operation:"remove"});
  assert.equal((await links()).length,1);
  const plan=await stored();
  plan.tabs=[{id:"deliverables",visible:false},{id:"library",visible:false}];
  await replace(plan);
  await deny("deliverables_list",ref);
  await deny("deliverables_save",{...input(),deliverable:{id,name:"Hidden"}});
  await deny("documents_save",{...input(),document:link});
  assert.equal((await read("teams_inbox",{...ref,name:"Alex"})).owned.length,0);
});

test("Private agent placement labels require an explicit RUDI owner and never grant access",async t=>{
  const {db,ref,read,deny,save,input,route,stored}=await example(t);
  const labels={permissions:"Read samples",context:"Private test",connectors:"Sandbox"};
  const member={name:"Scout",type:"agent",role:"Reviewer",supervisor:"Alex",...labels};
  await save("teams_member_save",{member});
  const exact={...ref,memberName:"Scout"};
  assert.equal((await read("teams_list",exact)).items[0].context,labels.context);
  for(const result of [await read("teams_list",ref),await read("teams_inbox",{...ref,name:"Scout"})])
    assert.doesNotMatch(JSON.stringify(result),/Private test|Read samples|Sandbox/);
  await save("teams_member_save",{previous:"Scout",member:{name:"Scout",context:""}});
  const profile=(await read("teams_list",exact)).items[0];
  assert.equal(profile.context,"");
  assert.equal(profile.permissions,labels.permissions);
  assert.equal((await db.prepare("SELECT count(*) n FROM members").first()).n,1);
  await deny("teams_member_save",{...input(),previous:"Alex",member:{name:"Alex",...labels}});
  await deny("teams_member_save",{...input(),previous:"Scout",member:{name:"Scout",access:{role:"owner"}}});
  const retry={...input(),connections:{sources:"New label"}};
  await read("initiatives_update",retry);
  for(const organization of [route.id,undefined]){
    await deny("teams_list",{...exact,organization});
    await deny("initiatives_update",{...retry,organization});
    await deny("initiatives_connections",{...ref,organization});
  }
  const before=await stored();
  await db.prepare("UPDATE members SET role='viewer'").run();
  await deny("teams_list",exact);
  await deny("initiatives_read",{...ref,includeLinks:true});
  await deny("initiatives_connections",ref);
  await deny("deliverables_list",ref);
  await deny("initiatives_update",retry);
  await deny("initiatives_link",{...input(),link:{title:"No",url:"https://example.org"}});
  assert.deepEqual(await stored(),before);
});

test("Campaign and Operation content respects enabled tools and rejects cross-initiative attachments",async t=>{
  const {client,db}=await identityFixture(t);
  const {read,call}=await client();
  const refs=[];
  for(const type of ["campaign","operation"]){
    const {id,revision}=await read("initiatives_create",{...scope,...request(),name:type,type,month:"2027-05",
      supervisor:type+" lead",connections:{sources:"Project files"}});
    const ref={...scope,id};
    const task=await read("tasks_save",{...ref,...request(),revision,task:{name:"Prepare",start:"2027-05-02"}});
    const doc=await read("documents_save",{...ref,...request(),revision:task.revision,
      document:{title:"Output",url:"https://example.org/"+type}});
    const item=await read("deliverables_save",{...ref,...request(),revision:doc.revision,
      deliverable:{name:"Deliver",owner:type+" lead"}});
    assert.equal((await read("deliverables_list",ref)).items[0].id,item.deliverableId);
    assert.equal((await read("initiatives_connections",ref)).connections.sources,"Project files");
    refs.push({...ref,revision:item.revision,documentId:doc.documentId,taskId:task.taskId});
  }
  const [campaign,operation]=refs;
  for(const mix of [{documentId:campaign.documentId},{taskId:campaign.taskId}])
    assert.ok((await call("tasks_document",{...operation,...mix,...request(),operation:"link"})).isError);
  const ref={...scope,id:campaign.id};
  await read("initiatives_update",{...ref,revision:campaign.revision,...request(),capabilities:["outreach"]});
  assert.ok((await call("deliverables_list",ref)).isError);
  assert.equal((await read("initiatives_read",ref)).deliverables,undefined);
  assert.deepEqual((await read("initiatives_report",{...ref,detail:true})).deliverables,[]);
  assert.deepEqual((await read("teams_inbox",{...ref,name:"campaign lead"})).owned,[]);
  assert.equal((await db.prepare("SELECT count(*) n FROM plan_activity WHERE details->>'$.action'='tasks_document'").first()).n,0);
});

test("authorized task detail and Library metadata identify the selected context",async t=>{
  const {ref,read,stored,replace,taskId}=await example(t);
  const plan=await stored();
  const labels={connectors:"Example",sources:"Files"};
  plan.tasks.find(task=>task.id===taskId).sourceLabels=labels;
  plan.library={folders:[],items:[{id:"guide",title:"Guide",url:"https://example.org/private"}],
    taskLinks:[{taskId,documentId:"guide",source:true}]};
  await replace(plan);
  const detail=await read("tasks_list",{...ref,taskId});
  assert.deepEqual(detail.items[0].sourceLabels,labels);
  const docs=await read("documents_list",{...ref,taskId});
  assert.deepEqual(docs.items[0].sourceTaskIds,[taskId]);
  assert.doesNotMatch(JSON.stringify([detail,docs]),/example\.org/);
});
