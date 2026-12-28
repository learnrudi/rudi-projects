import assert from "node:assert/strict";
import test from "node:test";
import * as app from "../src/plan.mjs";
const human={name:"Ari",type:"human",role:"Owner"};
const agent={name:"Scout",type:"agent",skills:"Research",connectors:"Public docs",context:"Brief",permissions:"Read only",supervisor:"Ari"};
test("campaign teams survive export and legacy files default to projects",()=>{
 const base=app.createPlan("Launch","2027-01","campaign");
 const plan=app.validatePlan({...base,objective:"Book demos",team:[human,agent]});
 const copy=app.decodePlan(app.encodePlan(plan,"demo")).plan;
 assert.equal(copy.type,"campaign");
 assert.equal(copy.team[1].skills,"Research");
 assert.equal(copy.team[1].supervisor,"Ari");
 assert.equal(app.validatePlan({name:"Legacy",month:"2027-01",tasks:[]}).type,"project");
 assert.throws(()=>app.validatePlan({...base,team:[agent]}),/supervisor/);
 assert.throws(()=>app.validatePlan({...base,team:[human,human]}),/unique/);
 assert.throws(()=>app.validatePlan({...base,type:"other"}),/type/);
});

for(const type of ["project","campaign","role"]){
  test(type+" preserves team groups and supervision through a profile change and two file saves",()=>{
    const team=[{...human,teamGroup:"Operations"},{...agent,teamGroup:"Research"}];
    const work={id:"a",kind:"work",status:"Planned",start:"2027-01-08",end:"2027-01-08",
      needs:[],notes:"",name:"Review",group:"Build",assignee:"Ari, Scout",lead:"Owner"};
    // V2 represents a chosen finish date. Operations are ongoing by design.
    for(const version of type==="role"?[1,3]:[1,2,3]){
      const input={...app.createPlan("Launch","2027-01",type),team,tasks:[{...work}]};
      if(version===2)input.endDate="2027-03-31";
      if(version===3)input.tasks[0].prerequisites=[{
        workspace:"0b9f7a52-6f0e-4c39-9d1b-2f1f3f0c1a77",project:"brief",task:"t1"}];
      const raw=JSON.stringify({version,edition:"legacy",plan:input});
      const first=app.decodePlan(raw).plan;
      const saved=app.encodePlan(first,"round-trip");
      assert.equal(JSON.parse(saved).version,version);
      const {plan}=app.decodePlan(saved);
      const renamed=app.putMember(plan,{...plan.team[0],name:"Jordan"},"Ari");
      const reopened=app.decodePlan(app.encodePlan(renamed,"later")).plan;
      assert.deepEqual(reopened.team.map(m=>m.teamGroup),["Operations","Research"]);
      assert.equal(reopened.team[1].supervisor,"Jordan");
      assert.equal(reopened.tasks[0].assignee,"Jordan, Scout");
      assert.deepEqual(reopened.tasks[0].prerequisites,input.tasks[0].prerequisites);
      assert.equal(reopened.endDate,input.endDate);
      assert.equal(reopened.tasks[0].start,work.start);
      assert.equal(reopened.tasks[0].end,work.end);
      assert.equal(reopened.type,type);
    }
  });
}

for(const type of ["project","campaign","role"]){
  test(type+" keeps connectors private to the initiative and preserves older teammate notes",()=>{
    const base=app.createPlan("Example","2027-01",type);
    const connections={connectors:"Salesforce · Gmail",sources:"Inbox · Order log"};
    const plan=app.validatePlan({...base,team:[human,agent],connections});
    const saved=app.encodePlan(plan,"save");
    assert.equal(JSON.parse(saved).version,5);
    const reopened=app.decodePlan(saved).plan;
    assert.deepEqual(reopened.connections,connections);
    assert.equal(reopened.team[1].connectors,"Public docs");
    assert.throws(()=>app.decodePlan(saved.replace('"version":5','"version":1')),/connections/);
    const other={...reopened};
    delete other.connections;
    assert.ok(app.dropsSavedFields(plan,{plan:other,supportsTaskLinks:true}));
    assert.ok(!app.dropsSavedFields(plan,{plan:other,supportsConnections:true}));
    assert.equal(app.decodePlan(app.encodePlan(other,"old")).plan.connections,undefined);
    for(const setup of [{sources:"x".repeat(601)},{connectors:[]},{password:"test"},null])
      assert.throws(()=>app.validatePlan({...base,connections:setup}));
  });
}

test("initiative responsibilities stay with the assignment through later edits and exports",()=>{
  const plan=app.createPlan("Product","2027-01");
  const details="Review the brief.\nApprove the launch date.";
  const member={...human,responsibilities:details};
  const edited=app.putMember({...plan,team:[member,agent]},{...member,role:"Reviewer"},member.name);
  const restored=app.decodePlan(app.encodePlan(edited,"round-trip")).plan;
  assert.equal(restored.team[0].responsibilities,details);
  assert.equal(restored.team[1].responsibilities,undefined);
  assert.throws(()=>app.putMember(edited,{...member,responsibilities:"x".repeat(601)},member.name),/600/);
});
