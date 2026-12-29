import test from "node:test";
import assert from "node:assert/strict";
import {identityFixture} from "../identity-fixture.mjs";

const organization="rudi";
const start="2027-03-02";
const work=(name,fields={})=>({name,start,...fields});
const requestId=()=>crypto.randomUUID();

async function setup(t,type="project"){
  const {db,client,route}=await identityFixture(t);
  const {call,read,sdk}=await client();
  const {id,revision}=await read("initiatives_create",{
    organization,requestId:requestId(),name:"Review",month:"2027-03",type,supervisor:"Robin"});
  const target={organization,id};
  const args=(revision,task)=>({...target,revision,requestId:requestId(),task});
  const save=(revision,task)=>read("tasks_save",args(revision,task));
  const parent=await save(revision,work("Publish",{group:"Launch",notes:"Keep notes"}));
  const detail=async(taskId,extra={})=>(await read("tasks_list",{...target,taskId,...extra})).items[0];
  const reject=async input=>assert.ok((await call("tasks_save",input)).isError,JSON.stringify(input.task));
  const stored=async()=>JSON.parse(await db.prepare("SELECT document FROM projects").first("document"));
  const seed=plan=>db.prepare("UPDATE projects SET document=?").bind(JSON.stringify(plan)).run();
  return {db,read,client,sdk,route,target,args,save,parent,detail,reject,stored,seed};
}

test("owner task creation inherits the section and reconciles parent progress across clients",async t=>{
  const {sdk,client,parent,read,target,args,save,detail,reject}=await setup(t);
  const secondClient=await client();
  const task=(await sdk.listTools()).tools.find(item=>item.name==="tasks_save").inputSchema.properties.task;
  assert.ok(task.properties.parentId&&task.properties.comment);
  const parentId=parent.taskId;
  const create=args(parent.revision,work("Verify",{parentId,assignee:"Robin",comment:"First step"}));
  const preview=await read("tasks_save",{...create,preview:true});
  assert.equal(preview.parentId,parentId);
  assert.equal(preview.appendsComment,true);
  assert.deepEqual((await detail(parentId)).children,[]);
  const first=await read("tasks_save",create);
  const retry=await secondClient.read("tasks_save",create);
  assert.equal(retry.duplicate,true);
  assert.equal(retry.taskId,first.taskId);
  const child=await detail(first.taskId);
  assert.equal(child.parentId,parentId);
  assert.equal(child.group,"Launch");
  assert.equal(child.assignee,"Robin");
  assert.deepEqual(child.comments.map(c=>c.text),["First step"]);
  const second=await save(first.revision,work("Ship",{parentId,group:"Launch"}));
  assert.deepEqual((await detail(parentId)).children,[first.taskId,second.taskId]);
  const one=await secondClient.read("tasks_save",args(second.revision,{id:first.taskId,status:"Done",comment:"Checked"}));
  assert.equal((await detail(parentId)).status,"In progress");
  assert.equal((await detail(first.taskId)).comments.at(-1).text,"Checked");
  await reject(args(one.revision,{id:parentId,status:"Done"}));
  const both=await save(one.revision,{id:second.taskId,status:"Done"});
  assert.equal((await detail(parentId)).status,"Done");
  assert.equal((await read("initiatives_read",target)).status,"Completed");
  await save(both.revision,work("Follow up",{parentId}));
  assert.equal((await detail(parentId)).status,"In progress");
  assert.equal((await read("initiatives_read",target)).status,"Active");
  const oldReplay=await read("tasks_save",create);
  assert.equal(oldReplay.appliedRevision,first.revision);
  assert.equal((await detail(parentId)).children.length,3);
});

test("new and edited children cannot bypass hierarchy or inherited work holds",async t=>{
  const {parent,stored,seed,args,save,detail,reject}=await setup(t,"campaign");
  const parentId=parent.taskId;
  const extra=await save(parent.revision,work("Gate"));
  const child=await save(extra.revision,work("Prepare",{parentId}));
  const plan=await stored();
  plan.tasks[1].kind="decision";
  await seed(plan);
  for(const invalid of [{parentId:"missing"},{parentId:""},{parentId:child.taskId},{parentId:extra.taskId},
    {parentId,group:"Different"},{parentId,assignee:"Unknown"},{parentId,start:"2026-03-02"}])
    await reject(args(child.revision,work("Invalid",invalid)));
  await reject(args(child.revision,{id:extra.taskId,parentId:child.taskId,name:"Move"}));
  await reject(args(child.revision,{id:child.taskId,parentId:child.taskId}));
  assert.deepEqual(await stored(),plan);
  for(const hold of [{status:"Blocked"},{needs:[extra.taskId]},{hiddenPrerequisites:true}]){
    const held=structuredClone(plan);
    Object.assign(held.tasks[0],hold);
    await seed(held);
    for(const status of ["In progress","Done"]){
      await reject(args(child.revision,work("Advance",{parentId,status})));
      await reject(args(child.revision,{id:child.taskId,status}));
    }
    assert.deepEqual(await stored(),held);
  }
  const planned=await save(child.revision,work("Wait",{parentId}));
  assert.equal((await detail(planned.taskId)).ready,false);
  assert.equal((await detail(planned.taskId)).prerequisites[0].inherited,true);
});

test("direct task comments preserve previous history and notes and stay out of summaries and receipts",async t=>{
  const {db,read,target,parent,stored,seed,args,detail,reject}=await setup(t,"operation");
  const id=parent.taskId;
  const plan=await stored();
  const prior=Array.from({length:5},(_,i)=>({text:"Earlier "+i,at:"2027-03-01T00:00:00Z",private:"keep"}));
  plan.tasks[0].comments=prior;
  plan.tasks[0].future="keep";
  await seed(plan);
  const message="Thread only\nSecond line";
  const input=args(parent.revision,{id,comment:"  "+message+"  "});
  const preview=await read("tasks_save",{...input,preview:true});
  assert.equal(preview.appendsComment,true);
  assert.deepEqual(await stored(),plan);
  const saved=await read("tasks_save",input);
  assert.equal(saved.taskId,id);
  assert.equal(await db.prepare("SELECT actor FROM edits WHERE revision=?").bind(saved.revision).first("actor"),"user");
  assert.equal((await read("tasks_save",input)).duplicate,true);
  await reject({...input,task:{id,comment:"Different"}});
  await reject(args(parent.revision,{id,comment:"Stale"}));
  const after=await stored();
  const last=after.tasks[0].comments.pop();
  assert.equal(last.text,message);
  assert.equal(new Date(last.at).toISOString(),last.at);
  assert.deepEqual(after,plan);
  const row=await detail(id);
  assert.equal(row.commentCount,6);
  assert.equal(row.comments.length,5);
  assert.deepEqual(row.comments.at(-1),last);
  assert.equal(row.notes,"Keep notes");
  const older=await detail(id,{commentOffset:row.nextCommentOffset});
  assert.deepEqual(older.comments,[{text:prior[0].text,at:prior[0].at}]);
  const activity=(await db.prepare("SELECT details FROM plan_activity").all()).results;
  const list=await read("tasks_list",target);
  assert.doesNotMatch(JSON.stringify([list,activity,saved,preview]),/Thread only|Earlier 0|Keep notes/);
  for(const bad of [{comment:" "},{comment:"x".repeat(2001)},{comment:"Mixed",appendNote:"Note"},
    {comment:{text:"Forged",at:"now"}},{comments:[]},{comment:"Hidden",id:"absent"}])
    await reject(args(saved.revision,{id,...bad}));
  assert.equal((await detail(id)).commentCount,6);
  const newChild=await read("tasks_save",args(saved.revision,work("Proof",{parentId:id})));
  const legacy=await stored();
  delete legacy.sections;
  await seed(legacy);
  await read("tasks_save",args(newChild.revision,{id:newChild.taskId,comment:"x".repeat(2000)}));
  const commented=await stored();
  assert.equal(commented.tasks[1].comments[0].text.length,2000);
  delete commented.tasks[1].comments;
  assert.deepEqual(commented,legacy);
});

test("subtask and comment saves respect owner scope, replay scope and transaction rollback",async t=>{
  const {db,route,parent,stored,args,read,reject}=await setup(t);
  const id=parent.taskId;
  const child=args(parent.revision,work("Private child",{parentId:id}));
  const note=args(parent.revision,{id,comment:"Private text"});
  const before=await stored();
  for(const input of [child,note])await reject({...input,organization:route.id});
  await db.prepare("CREATE TRIGGER fail_receipt BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test'); END").run();
  for(const input of [child,note])await reject(input);
  assert.deepEqual(await stored(),before);
  await db.prepare("DROP TRIGGER fail_receipt").run();
  const saved=await read("tasks_save",note);
  const snapshot=await stored();
  await db.prepare("UPDATE members SET role='viewer'").run();
  await reject(note);
  await reject({...child,revision:saved.revision});
  await reject(args(saved.revision,{id,comment:"No access"}));
  assert.deepEqual(await stored(),snapshot);
});
