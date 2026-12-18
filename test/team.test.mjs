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