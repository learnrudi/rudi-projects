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
