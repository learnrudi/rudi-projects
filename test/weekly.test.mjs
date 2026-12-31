import {strict as assert} from "node:assert";
import test from "node:test";
import {analytics,changeRetirement,createPlan,decodePlan,editRecord,encodePlan,updateTask,validatePlan} from "../src/plan.mjs";
import {monday,roleWindow,scheduledWeek,scheduleSeries,weekStarts} from "../src/weekly.mjs";

const jan="2027-01-25",feb="2027-02-01";
const task={id:"daily",group:"Triage",name:"Check inbox",kind:"work",needs:[],assignee:"Dana",lead:"Clerk",
  sources:"Requests",start:jan,end:jan,status:"Done",notes:"Handled request 17",review:"error",completedOn:jan};
function role(){
  return validatePlan({...createPlan("Operations","2027-01","role"),tasks:[task],
    deliverables:[{id:"report",name:"Handoff",due:"2027-01-29",status:"Accepted",
      criteria:"List open items",notes:"Ready",link:"https://example.org/old"}]});
}

test("weekday and Friday schedules have independent records and never copy prior results",()=>{
  const first=scheduleSeries(role(),"tasks","daily","weekdays");
  const plan=validatePlan(scheduleSeries(first,"deliverables","report","weekly"));
  const saved=decodePlan(encodePlan(plan,"weekly")).plan;
  assert.deepEqual(saved,plan);
  assert.equal(plan.tasks.at(-1).end,"2027-03-31");
  assert.equal(roleWindow(plan,jan).tasks.length,5);
  for(const date of [feb,"2027-02-08","2027-02-15"]){
    const week=roleWindow(plan,date);
    assert.equal(week.tasks.length,5);
    assert.equal(week.tasks[0].start,date);
    assert.ok(week.tasks.every(t=>!t.notes&&!t.review&&!t.completedOn&&t.status==="Planned"&&t.sources==="Requests"));
    assert.equal(week.deliverables.length,1);
    assert.equal(week.deliverables[0].status,"Planned");
    assert.equal(week.deliverables[0].criteria,"List open items");
    assert.equal(week.deliverables[0].link,"");
  }
  assert.equal(roleWindow(plan,jan).tasks[0].notes,task.notes);
  assert.throws(()=>scheduleSeries(saved,"tasks","daily","weekly"),/already exists/);
  assert.deepEqual(plan,saved);
});

test("last weekday, weekend, year boundary and missing dates",()=>{
  assert.equal(monday("2027-01-03"),"2026-12-28");
  assert.equal(weekStarts(role())[0],"2026-12-28");
  const last=scheduleSeries(role(),"deliverables","report","monthly");
  assert.deepEqual(last.deliverables.map(d=>d.due),["2027-01-29","2027-02-26","2027-03-31"]);
  const bad=role();
  bad.deliverables[0].due="";
  assert.throws(()=>scheduleSeries(bad,"deliverables","report","weekly"),/date within/);
  assert.throws(()=>scheduleSeries(bad,"tasks","daily","sometimes"),/valid operation schedule/);
  bad.tasks[0].end="2027-02-02";
  assert.throws(()=>scheduleSeries(bad,"tasks","daily","weekly"),/one-day/);
  assert.throws(()=>validatePlan({...role(),type:"project",tasks:[],deliverables:last.deliverables}),/operation schedule/);
});

test("a carried task keeps its ID, belongs to one completion week and leaves the next queue",()=>{
  const before=updateTask(role(),{...task,status:"Blocked"});
  const original=roleWindow(before,jan).tasks[0];
  const carried=roleWindow(before,feb).tasks[0];
  assert.equal(carried.id,original.id);
  assert.equal(analytics(before).quality.rate,null);
  const after=updateTask(before,{...carried,status:"Done",completedOn:feb,review:"correct"});
  assert.equal(roleWindow(after,jan).tasks[0].status,"Blocked");
  assert.equal(analytics(roleWindow(after,jan)).quality.reviewed,0);
  assert.equal(analytics(roleWindow(after,feb)).quality.reviewed,1);
  assert.equal(roleWindow(after,"2027-02-08").tasks.length,0);
  assert.equal(analytics(after).tasks.Done,1);
  assert.equal(roleWindow(after,"").tasks.length,1);
});

test("error rate counts reviewed completions only, clears on reopen and rejects invalid data",()=>{
  const base=role();
  const mixed=validatePlan({...base,tasks:[task,{...task,id:"other",review:"correct"},
    {...task,id:"unchecked",review:""},{...task,id:"waiting",status:"Blocked"}]});
  assert.deepEqual(analytics(mixed).quality,{completed:3,reviewed:2,errors:1,rate:50});
  const reopened=updateTask(mixed,{...task,status:"In progress"});
  assert.deepEqual(analytics(reopened).quality,{completed:2,reviewed:1,errors:0,rate:0});
  assert.equal(reopened.tasks[0].completedOn,undefined);
  assert.throws(()=>updateTask(base,{...task,review:"partial"}),/review/);
  assert.throws(()=>updateTask(base,{...task,completedOn:"2027-02-30"}),/completion date/);
});

test("a saved role keeps generating work after March without storing browsed weeks",()=>{
  const seed=scheduleSeries(role(),"tasks","daily","weekdays");
  const regular=scheduleSeries(seed,"deliverables","report","weekly");
  const original=encodePlan(regular,"weekly");
  for(const week of ["2027-03-29","2027-04-05","2028-01-03","2035-12-31"]){
    const scope=roleWindow(regular,week);
    assert.equal(scope.tasks.length,5);
    assert.equal(scope.tasks[0].start,week);
    assert.equal(scope.deliverables.length,1);
    assert.equal(scope.deliverables[0].status,"Planned");
    assert.deepEqual(scope,roleWindow(scheduledWeek(regular,week),week));
  }
  assert.equal(encodePlan(regular,"weekly"),original);
  const legacy=validatePlan(regular);
  for(const item of [...legacy.tasks,...legacy.deliverables])delete item.repeatFrom;
  assert.equal(roleWindow(legacy,"2027-04-05").tasks.length,5);
  assert.equal(roleWindow(legacy,"2027-04-05").deliverables.length,1);
  const leap=scheduleSeries(role(),"deliverables","report","monthly");
  assert.equal(roleWindow(leap,"2028-02-28").deliverables[0].due,"2028-02-29");
  assert.equal(roleWindow(leap,"2027-07-26").deliverables[0].due,"2027-07-30");
});

test("updates to a later occurrence survive export, reopen and weekly navigation",()=>{
  const weekly=scheduleSeries(scheduleSeries(role(),"tasks","daily","weekly"),"deliverables","report","weekly");
  const date="2027-04-05";
  const base=scheduledWeek(weekly,date);
  const {tasks:[item],deliverables:[report]}=roleWindow(base,date);
  const edited=updateTask(base,{...item,status:"Done",notes:"Checked April items",completedOn:date,review:"correct"});
  const done=editRecord(edited,"deliverable",{id:report.id,status:"Accepted",notes:"April output"});
  const copy=decodePlan(encodePlan(done,"rollover")).plan;
  const viewed=roleWindow(copy,date);
  assert.equal(viewed.tasks.length,1);
  assert.equal(viewed.tasks[0].notes,"Checked April items");
  assert.equal(viewed.deliverables[0].notes,"April output");
  assert.equal(analytics(viewed).quality.rate,0);
  assert.equal(analytics(roleWindow(copy,jan)).quality.rate,100);
  assert.equal(analytics(roleWindow(copy,"2027-04-12")).quality.rate,null);
  assert.equal(weekStarts(copy).at(-1),date);
  const moved=updateTask(copy,{...viewed.tasks[0],start:"2027-04-06",end:"2027-04-06"});
  assert.equal(roleWindow(moved,date).tasks.length,1);
  assert.equal(roleWindow(moved,"2027-04-12").tasks[0].start,"2027-04-12");
});

test("a new series can begin after the initial timeline, while projects retain limits",()=>{
  const late={...task,start:"2028-05-01",end:"2028-05-01",status:"Planned",sources:undefined};
  const seed=updateTask(role(),late);
  const scheduled=scheduleSeries(seed,"tasks","daily","weekly");
  assert.equal(roleWindow(scheduled,"2028-05-08").tasks.length,1);
  assert.equal(roleWindow(scheduled,jan).tasks.length,0);
  assert.throws(()=>updateTask(createPlan("Build","2027-01"),late),/dates between/);
  assert.throws(()=>updateTask(createPlan("Reach","2027-01","campaign"),late),/dates between/);
});

test("recurring tasks copy selected inputs, leaving other attachments on their own occurrence",()=>{
  const seed=role();
  const labels={connectors:"Mail",sources:"Order log · Event log"};
  seed.tasks[0].sourceLabels=labels;
  seed.library={folders:[],items:["guide","results"].map(id=>({id,title:id,url:"https://example.org/"+id})),
    taskLinks:[{taskId:"daily",documentId:"guide",source:true},{taskId:"daily",documentId:"results"}]};
  const first=validatePlan(scheduleSeries(seed,"tasks","daily","weekly"));
  const next=scheduledWeek(first,"2027-05-03");
  const snapshot=encodePlan(next,"weekly");
  assert.equal(JSON.parse(snapshot).version,8);
  assert.deepEqual(decodePlan(snapshot).plan,next);
  for(const row of next.tasks.slice(1)){
    assert.deepEqual(row.sourceLabels,labels);
    assert.deepEqual(next.library.taskLinks.filter(link=>link.taskId===row.id),
      [{taskId:row.id,documentId:"guide",source:true}]);
  }
  assert.equal(scheduledWeek(next,"2027-05-03"),next);
  assert.equal(seed.library.taskLinks.length,2);
  assert.throws(()=>decodePlan(snapshot.replace('"version":8','"version":4')),/Task sources/);
  for(const sourceLabels of [{secret:"x"},{sources:[]},null,{connectors:"x".repeat(601)}])
    assert.throws(()=>validatePlan({...seed,tasks:[{...task,sourceLabels}]}));
  seed.library.taskLinks[0].source="false";
  assert.throws(()=>validatePlan(seed),/Invalid Library source/);
});

test("retiring an occurrence keeps its siblings, retiring the seed stops new dates",()=>{
  const scheduled=validatePlan(scheduleSeries(role(),"tasks","daily","weekly"));
  const retire=(plan,id)=>changeRetirement(plan,id,{retireReason:"Replanned",retiredBy:"Dana"});
  const second=scheduled.tasks[1];
  const next=retire(scheduled,second.id);
  assert.ok(!roleWindow(next,second.start).tasks.some(t=>t.id===second.id));
  assert.ok(roleWindow(next,"2027-04-05").tasks.length);
  const stopped=retire(next,"daily");
  assert.equal(roleWindow(stopped,"2027-04-05").tasks.length,0);
  assert.equal(stopped.tasks.length,scheduled.tasks.length);
  assert.ok(roleWindow(changeRetirement(stopped,"daily",{restore:true}),"2027-04-05").tasks.length);
});
