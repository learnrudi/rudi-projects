import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,validatePlan,encodePlan,decodePlan} from "../src/plan.mjs";

test("a portable viewer can select Board or Calendar independently without editing rights",()=>{
  for(const layout of ["board","calendar"]){
    const plan=createPlan("Sample","2027-02");
    const tabs={overview:"hidden",tasks:"hidden",[layout]:"view"};
    const member={type:"human",name:"Sample reader",access:{role:"viewer",tabs}};
    plan.team=[member];
    assert.deepEqual(decodePlan(encodePlan(plan,"draft")).plan.team[0].access,member.access);
    tabs[layout]="edit";
    for(const role of ["viewer","contributor"]){
      member.access.role=role;
      assert.throws(()=>validatePlan(plan),/Invalid tab permission/);
    }
  }
});
