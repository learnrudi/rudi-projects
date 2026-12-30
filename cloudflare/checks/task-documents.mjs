import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner} from "../workspace-fixture.mjs";
import {examplePlans} from "../../scripts/examples.mjs";

async function setup(t){
  const app=await fixture();
  t.after(app.dispose);
  const {send,db}=app;
  const post=(action,fields,email=owner)=>send("/workspace/api",email,{action,...fields});
  const [plan]=examplePlans();
  delete plan.connections; // Exercise the older task-document format separately.
  const {slug}=await (await post("save",{plan})).json();
  const path="/workspace/plans/"+slug;
  const read=async(email=owner)=>{
    const res=await send(path,email);
    assert.equal(res.status,200);
    const html=await res.text();
    return JSON.parse(html.split('id="baseline">')[1].split("</script>")[0]);
  };
  const write=(email,{edition,plan},support=true)=>send(path,email,{revision:edition,plan,supportsTaskLinks:support});
  const grant=async(email,role)=>{
    const {code}=await (await post("invite",{email,role,slug})).json();
    assert.equal((await post("accept",{code},email)).status,200);
  };
  const tabs=(email,values)=>db.prepare("INSERT OR REPLACE INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at) VALUES(?,?,?,1,'owner','now')")
    .bind(slug,email,JSON.stringify(values)).run();
  return {path,read,write,grant,tabs,send};
}

test("hosted task links survive reload, reject stale clients and require both views",async t=>{
  const {path,read,write,grant,tabs,send}=await setup(t);
  const user="reader@example.org";
  await grant(user,"viewer");
  const original=await read();
  assert.equal(original.version,4);
  const change=structuredClone(original);
  change.plan.library.taskLinks.push({taskId:"package",documentId:"file-1"});
  assert.equal((await write(owner,change)).status,200);
  assert.equal((await write(owner,original)).status,409);
  const visible=await read(user);
  assert.deepEqual(visible.plan.library.taskLinks,change.plan.library.taskLinks);
  assert.equal((await write(user,visible)).status,403);
  await tabs(user,["library"]);
  const documents=await read(user);
  assert.equal(documents.plan.library.taskLinks,undefined);
  assert.ok(documents.plan.library.items.length);
  assert.deepEqual(documents.plan.tasks,[]);
  assert.notEqual(documents.version,4);
  await tabs(user,["tasks"]);
  const tasks=await read(user);
  assert.equal(tasks.plan.library,undefined);
  assert.notEqual((await send(path+"/files/file-0",user)).status,200);
  const lost=await read();
  delete lost.plan.library.taskLinks;
  assert.equal((await write(owner,lost,false)).status,409);
  assert.equal((await write(owner,lost)).status,200);
  const saved=await read();
  assert.equal(saved.plan.library.taskLinks,undefined);
  assert.deepEqual(saved.plan.library.items,original.plan.library.items);
});

test("contributors cannot forge document links and hidden links survive schedule edits",async t=>{
  const {read,write,grant,tabs}=await setup(t);
  const user="editor@example.org";
  await grant(user,"contributor");
  await tabs(user,["tasks","library"]);
  const forged=await read(user);
  const links=structuredClone(forged.plan.library.taskLinks);
  forged.plan.library.taskLinks[0].taskId="decision";
  assert.equal((await write(user,forged)).status,403);
  await tabs(user,["tasks"]);
  const edit=await read(user);
  assert.equal(edit.plan.library,undefined);
  edit.plan.tasks.find(task=>task.id==="drawer").name="A new name";
  assert.equal((await write(user,edit)).status,200);
  assert.deepEqual((await read()).plan.library.taskLinks,links);
  const remove=await read(user);
  remove.plan.tasks=remove.plan.tasks.filter(task=>task.id!=="drawer");
  for(const task of remove.plan.tasks)task.needs=task.needs.filter(id=>id!=="drawer");
  assert.equal((await write(user,remove)).status,200);
  const final=(await read()).plan.library;
  assert.deepEqual(final.taskLinks,links.filter(link=>link.taskId!=="drawer"));
  assert.deepEqual(final.items,forged.plan.library.items);
});

test("only owners can change setup and old editors cannot silently discard connections",async t=>{
  const {read,write,grant,send,path}=await setup(t);
  const original=await read();
  const connections={connectors:"Salesforce · Gmail",sources:"Sales reports"};
  original.plan.connections=connections;
  assert.equal((await write(owner,original)).status,200);
  const saved=await read();
  assert.equal(saved.version,5);
  assert.deepEqual(saved.plan.connections,connections);
  assert.ok(saved.plan.library.taskLinks);
  const user="editor@example.org";
  await grant(user,"contributor");
  const edit=await read(user);
  assert.equal(edit.plan.connections,undefined);
  edit.plan.connections={connectors:"Unapproved",sources:"Other"};
  assert.equal((await write(user,edit)).status,403);
  delete edit.plan.connections;
  edit.plan.tasks[0].name="Updated work";
  assert.equal((await write(user,edit)).status,200);
  const latest=await read();
  assert.deepEqual(latest.plan.connections,connections);
  delete latest.plan.connections;
  assert.equal((await write(owner,latest)).status,409);
  assert.equal((await send(path,owner,{revision:latest.edition,plan:latest.plan,supportsConnections:true})).status,200);
  assert.equal((await read()).version,4);
});

test("task sources share only selected labels and protect Library links across editor versions",async t=>{
  const {read,send,path,grant,tabs,write}=await setup(t);
  const {plan,edition}=await read();
  const labels={connectors:"Mail",sources:"Order log"};
  plan.connections={connectors:"Mail · Private service",sources:"Order log · Other"};
  plan.tasks[0].sourceLabels=labels;
  plan.library.taskLinks[0].source=true;
  assert.equal((await send(path,owner,{revision:edition,plan,supportsTaskSources:true})).status,200);
  const saved=await read();
  assert.equal(saved.version,8);
  assert.equal(saved.plan.library.taskLinks[0].source,true);
  assert.equal((await write(owner,saved)).status,409);
  const email="schedule@example.org";
  await grant(email,"contributor");
  await tabs(email,["tasks"]);
  const partial=await read(email);
  assert.deepEqual(partial.plan.tasks[0].sourceLabels,labels);
  assert.equal(partial.plan.connections,undefined);
  assert.equal(partial.plan.library,undefined);
  partial.plan.tasks[0].sourceLabels.connectors="Other";
  assert.equal((await write(email,partial)).status,403);
  delete partial.plan.tasks[0].sourceLabels;
  partial.plan.tasks[0].notes="Revised";
  assert.equal((await write(email,partial)).status,200);
  const again=await read();
  assert.equal(again.plan.tasks[0].notes,"Revised");
  assert.deepEqual(again.plan.tasks[0].sourceLabels,labels);
  assert.equal(again.plan.library.taskLinks[0].source,true);
  delete again.plan.tasks[0].sourceLabels;
  delete again.plan.library.taskLinks[0].source;
  assert.equal((await send(path,owner,{revision:again.edition,plan:again.plan,supportsTaskSources:true})).status,200);
  assert.equal((await read()).version,5);
});
