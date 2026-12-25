import test from "node:test";
import assert from "node:assert/strict";
import {createPlan,decodePlan,encodePlan,validatePlan} from "../src/plan.mjs";

const file={id:"brief",title:"Brief",folder:"",filename:"brief.txt"};
const plan=item=>({...createPlan("Harbor","2027-01"),library:{folders:[],items:[{...file,...item}]}});
const digest="a".repeat(64);

test("only a hosted page can list a file without its contents",()=>{
  const listed=plan({digest});
  assert.deepEqual(validatePlan(listed,true).library.items,[{...file,digest}]);
  assert.equal(JSON.parse(encodePlan(listed,"r1",true)).plan.library.items[0].digest,digest);
  // A saved copy, an import, the CLI and MCP all need the file itself.
  assert.throws(()=>validatePlan(listed),/document data/);
  assert.throws(()=>encodePlan(listed,"copy"),/document data/);
  assert.throws(()=>decodePlan(JSON.stringify({version:1,edition:"copy",plan:listed})),/document data/);
  for(const bad of [{},{digest:""},{digest:"../"+"a".repeat(61)},{digest:digest.toUpperCase()},{digest:1}])
    assert.throws(()=>validatePlan(plan(bad),true),/document data/);
});

test("contents win over a digest, so a page can always send a file in full",()=>{
  const [item]=validatePlan(plan({digest,data:btoa("Harbor")}),true).library.items;
  assert.deepEqual(item,{...file,data:btoa("Harbor")});
});
