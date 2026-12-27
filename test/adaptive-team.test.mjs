import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,validatePlan,putMember,encodePlan,decodePlan} from "../src/plan.mjs";

const manager=plan=>plan.team.filter(m=>m.skills==="rudi-initiative-manager");
const reopen=plan=>decodePlan(encodePlan(plan,"sample")).plan;
for(const type of ["project","campaign","role"]){
  test(type+" defaults to one inactive manager without mutating legacy reads",()=>{
    const fresh=createPlan("Sample","2027-01",type);
    const [m]=manager(fresh);
    assert.equal(fresh.team.length,1);
    assert.match(m.role,/Setup required/);
    assert.equal(m.supervisor,"");
    assert.equal(m.connectors,"");
    assert.equal(m.access,undefined);
    assert.deepEqual(reopen(reopen(fresh)).team,fresh.team);
    const legacy={...fresh,team:[]};
    assert.deepEqual(reopen(legacy).team,[]);
    assert.deepEqual(validatePlan({...legacy,team:undefined}).team,[]);
    assert.deepEqual(putMember(fresh,{name:"Candidate",type:"human"}).team[0],m);
    const human={name:"Owner",type:"human",access:{role:"owner",tabs:{}}};
    const linked=putMember(fresh,human);
    assert.equal(manager(linked)[0].supervisor,"Owner");
    assert.equal(manager(putMember(linked,{...human,name:"Second"}))[0].supervisor,"Owner");
    assert.equal(manager(fresh)[0].supervisor,"");
    const draft=putMember(fresh,{name:"Sam",type:"human"});
    const assigned=putMember(draft,{...m,supervisor:"Sam"},m.name);
    assert.match(manager(assigned)[0].role,/Adaptive team/);
    const paused=putMember(assigned,{...manager(assigned)[0],supervisor:""},m.name);
    assert.deepEqual(manager(paused)[0],m);
  });
  test(type+" honors the confirmed supervisor without granting access",()=>{
    const first=createPlan("A","2027-01",type,"Sam");
    const second=createPlan("B","2027-01",type,"Alex");
    assert.equal(manager(first)[0].supervisor,"Sam");
    assert.ok(first.team.every(m=>m.access===undefined));
    assert.equal(manager(reopen(second))[0].supervisor,"Alex");
    assert.throws(()=>createPlan("A","2027-01",type,"Initiative Manager"));
    assert.throws(()=>createPlan("A","2027-01",type," "));
  });
}
