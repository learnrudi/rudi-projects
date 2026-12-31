import test from "node:test";
import assert from "node:assert/strict";
import * as app from "../src/plan.mjs";

test("a fresh project is empty and its three calendar months can span a year", () => {
  const value = app.createPlan("Studio", "2028-12");
  assert.deepEqual(value.tasks, []);
  assert.equal(value.name, "Studio");
  assert.deepEqual(app.bounds(value), ["2028-12-01", "2029-02-28"]);
  assert.deepEqual(app.bounds(app.createPlan("Review", "2028-01")), ["2028-01-01", "2028-03-31"]);
  assert.throws(() => app.createPlan("Bad month", "2028-13"), /month/);
});

const empty = app.createPlan("Spring", "2028-01");
const item = {id:"t1",name:"First task",group:"Phase A",kind:"work",assignee:"Rae",lead:"Design",
  start:"2028-01-26",end:"2028-02-04",status:"Planned",notes:"",needs:[]};


test("parent progress follows four subtasks, including old plans and undo",()=>{
  const children=["a","b","c","d"].map(id=>({...item,id,parentId:item.id}));
  let plan=app.validatePlan({...empty,tasks:[item,...children]});
  const set=(i,status)=>plan=app.updateTask(plan,{...plan.tasks[i],status});
  assert.equal(plan.tasks[0].status,"Planned");
  for(let i=1;i<=4;i++){
    set(i,"Done");
    assert.equal(plan.tasks[0].status,i===4?"Done":"In progress");
    assert.deepEqual(app.decodePlan(app.encodePlan(plan,"test")).plan,plan);
  }
  const finished=plan;
  for(let i=4;i>=1;i--){
    set(i,"Planned");
    assert.equal(plan.tasks[0].status,i===1?"Planned":"In progress");
  }
  assert.equal(finished.tasks[0].status,"Done");
  const older=[{...children[0],status:"Done"},item,{...children[1],status:"Done"},...children.slice(2)];
  const loaded=app.validatePlan({...empty,tasks:older});
  assert.equal(loaded.tasks[1].status,"In progress");
  assert.equal(item.status,"Planned");
  assert.throws(()=>app.updateTask(loaded,item),/subtask/);
  assert.equal(app.removeTask(app.removeTask(loaded,"a"),"b").tasks[0].status,"Planned");
});

test("reopening even a single subtask resumes work without carrying a completion review",()=>{
  const only={...item,id:"only",parentId:item.id,status:"Done"};
  const plan=app.validatePlan({...empty,tasks:[item,only]});
  const next=app.updateTask(plan,{...only,status:"Planned"});
  assert.equal(next.tasks[0].status,"In progress");
  assert.deepEqual(app.validatePlan(next),next);
  const manual={...item,status:"Done",review:"correct",completedOn:item.end,lastOpen:"Planned"};
  const added=app.updateTask({...empty,tasks:[manual]},{...only,status:"Planned"});
  assert.deepEqual(added.tasks[0],{...item,status:"In progress"});
});

test("a parent's check follows its children across reopen, reparent, detach and reload",()=>{
  const first={...item,status:"Blocked"};
  const second={...item,id:"t2",name:"Another",status:"In progress"};
  const child={...item,id:"c",parentId:first.id,status:"Done"};
  const decision={...child,id:"approval",kind:"decision",end:item.start,status:"Planned"};
  let p=app.validatePlan({...empty,tasks:[first,second,child,decision]});
  assert.equal(p.tasks[0].status,"Blocked");
  assert.throws(()=>app.updateTask(p,{...first,status:"Done"}),/subtasks/);
  p=app.updateTask(p,{...decision,status:"Done"});
  assert.equal(p.tasks[0].status,"Done");
  assert.equal(app.analytics(p).tasks.Done,3);
  assert.equal(p.tasks[1].status,"In progress");
  p=app.decodePlan(app.encodePlan(p,"sample")).plan;
  p=app.updateTask(p,{...child,status:"Planned"});
  assert.equal(p.tasks[0].status,"Blocked");
  assert.equal(p.tasks[3].status,"Done");
  p=app.updateTask(p,{...child,parentId:second.id});
  assert.deepEqual(p.tasks.map(t=>t.status),["Done","Done","Done","Done"]);
  p=app.updateTask(p,{...child,parentId:""});
  assert.equal(p.tasks[1].status,"In progress");
  p=app.updateTask(p,{...item,id:"late",parentId:first.id});
  assert.equal(p.tasks[0].status,"Blocked");
  assert.equal(p.tasks[3].status,"Done");
  assert.equal(first.status,"Blocked");
});

test("adding and renaming work preserves references, membership and other fields", () => {
  const one = app.updateTask(empty, item);
  const two = app.updateTask(one, {...item,id:"t2",name:"Next task",needs:["t1"]});
  const changed = app.updateTask(two, {...item,name:"  New name  "});
  assert.deepEqual(changed.tasks, [{...item,name:"New name"},two.tasks[1]]);
  assert.equal(empty.tasks.length,0);
  assert.equal(two.tasks[0].name,"First task");
  assert.throws(()=>app.updateTask(two,{...item,needs:["t2"]}),/cycle/);
  assert.throws(()=>app.updateTask(one,{...item,name:"   "}),/name/);
  assert.throws(()=>app.updateTask(one,{...item,end:"2028-02-30"}),/date/);
});

test("dragging across leap day retains duration, respects the timeline and keeps milestones single-day",()=>{
  const drag = (mode,n,t=item)=>app.shiftDates(empty,t,mode,n);
  assert.deepEqual(drag("move",33),["2028-02-28","2028-03-08"]);
  assert.deepEqual(drag("move",190),["2028-03-22","2028-03-31"]);
  assert.deepEqual(drag("start",100),["2028-02-04","2028-02-04"]);
  assert.deepEqual(drag("end",-100),["2028-01-26","2028-01-26"]);
  assert.deepEqual(drag("move",-120,{...item,kind:"decision",end:item.start}),["2028-01-01","2028-01-01"]);
});

test("editable downloads safely round-trip custom titles, notes and IDs and reject damaged input",()=>{
  const edited = app.updateTask(empty,{...item,name:"<Design>",notes:"</script>\nReview"});
  const raw = app.encodePlan(edited,"edition-1");
  assert.equal(raw.includes("<"),false);
  assert.deepEqual(app.decodePlan(raw),{plan:edited,edition:"edition-1"});
  const bad = JSON.parse(raw);
  bad.plan.tasks[0].needs=["missing"];
  assert.throws(()=>app.decodePlan(JSON.stringify(bad)),/dependency/);
  assert.throws(()=>app.decodePlan(raw,"another"));
});

test("same browser restores edits only for this path and copy and refuses to overwrite newer changes",()=>{
  const values=new Map();
  const storage=()=>({getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)});
  const open=(file="a",id="original")=>app.planStore(storage,file,id);
  const first=open(),stale=open();
  first.load();stale.load();
  const changed=app.updateTask(empty,item);
  assert.equal(first.save(changed),true);
  assert.deepEqual(open().load(),changed);
  assert.equal(open("b").load(),null);
  assert.equal(open("a","second").load(),null);
  assert.equal(stale.save(empty),false);
  assert.equal(app.planStore(()=>{throw Error()},"a","x").save(empty),false);
});

test("retirement keeps evidence, dependencies, assignments and links through restore",()=>{
  const first={...item,notes:"Keep the brief",priority:"High",status:"In progress",
    comments:[{at:"2028-01-01T12:00:00.000Z",text:"Original review"}]};
  const plan=app.validatePlan({...empty,tasks:[first,{...item,id:"new"}],
    library:{items:[{id:"source",title:"Reference",url:"https://example.org/"}],folders:[],taskLinks:[{taskId:first.id,documentId:"source"}]}});
  const input={retireReason:"Combined work",retiredBy:"Rae",replacementId:"new"};
  for(const bad of [{retireReason:" "},{retiredBy:""},{replacementId:"gone"},{replacementId:item.id}])
    assert.throws(()=>app.changeRetirement(plan,item.id,{...input,...bad}));
  const retired=app.changeRetirement(plan,item.id,input);
  const raw=app.encodePlan(retired,"spring");
  assert.equal(JSON.parse(raw).version,10);
  assert.throws(()=>app.decodePlan(JSON.stringify({...JSON.parse(raw),version:1})),/planning/);
  const saved=app.decodePlan(raw).plan;
  assert.equal(saved.tasks[0].retired.replacementId,"new");
  assert.deepEqual(app.memberTasks(saved,"Rae").map(t=>t.id),["new"]);
  assert.equal(app.analytics(saved).tasks["In progress"],0);
  assert.throws(()=>app.updateTask(saved,{...first,notes:"replace"}),/Restore/);
  assert.throws(()=>app.removeTask(saved,"new"),/Restore/);
  assert.throws(()=>app.removeTask(saved,item.id),/Restore/);
  assert.throws(()=>app.changeRetirement(saved,item.id,input));
  assert.throws(()=>app.changeRetirement(saved,"new",{restore:true}));
  const restored=app.changeRetirement(saved,item.id,{restore:true});
  const {retirementHistory,...original}=restored.tasks[0];
  assert.deepEqual(original,plan.tasks[0]);
  assert.deepEqual(restored.library,plan.library);
  assert.equal(retirementHistory[0].reason,input.retireReason);
  assert.equal(retirementHistory[0].by,"Rae");
  assert.ok(retirementHistory[0].restoredAt);
  assert.deepEqual(app.decodePlan(app.encodePlan(restored,"spring")).plan,restored);
});

test("retired subtasks leave rollups, blockers and sibling links intact",()=>{
  const child={...item,id:"open",parentId:item.id};
  const plan=app.validatePlan({...empty,tasks:[item,child,{...child,id:"closed",status:"Done"},{...item,id:"other",needs:["open"]}]});
  const input={retireReason:"Scope change",retiredBy:"Rae"};
  const retire=(p,id)=>app.changeRetirement(p,id,input);
  assert.throws(()=>retire(plan,item.id),/subtasks/);
  assert.throws(()=>retire(plan,"open"),/dependent/);
  const next=retire(app.updateTask(plan,{...plan.tasks[3],needs:[]}),"open");
  assert.equal(next.tasks[0].status,"Done");
  assert.throws(()=>app.updateTask(next,plan.tasks[3]),/retired/);
  const restored=app.changeRetirement(next,"open",{restore:true});
  assert.equal(restored.tasks[0].status,"In progress");
  const all=retire(retire(next,"closed"),item.id);
  assert.throws(()=>app.changeRetirement(all,"open",{restore:true}),/parent/);
  assert.equal(app.dropsSavedFields(all,{plan:empty}),true);
});
