import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {demoFiles} from "../scripts/package-demo.mjs";
import {build} from "../scripts/package.mjs";
import {decodePlan,encodePlan} from "../src/plan.mjs";

const files=demoFiles();
const home=files["index.html"];
const portfolio=files["portfolio.html"];
const samples=JSON.parse(home.match(/id="exampleData">([^<]+)<\/script>/)[1]);

test("the public gallery and portfolio ship the same editable examples with supervised teams",()=>{
  const schedule=JSON.parse(portfolio.match(/id="schedule-data">([^<]+)<\/script>/)[1]);
  assert.deepEqual(schedule.examples,samples);
  assert.deepEqual(samples.map(s=>s.type),["project","campaign","role"]);
  const titles=["Project Manager","Campaign Manager","Operations Manager"];
  for(const [index,sample] of samples.entries()){
    const managers=sample.team.filter(m=>m.skills==="rudi-initiative-manager");
    assert.equal(managers.length,1);
    assert.equal(managers[0].name,titles[index]);
    assert(sample.team.some(m=>m.type==="human"&&m.name===managers[0].supervisor));
    assert(sample.library.taskLinks.length>0);
    assert.deepEqual(decodePlan(encodePlan(sample,"sample")).plan,sample);
  }
  assert(samples[1].deliverables.length && samples[1].prospects.length && samples[1].sequences.length);
  assert(samples[2].tasks.some(t=>t.cadence==="weekly"));
  assert(samples[2].library.taskLinks.some(t=>t.taskId==="refund"));
  assert(!build().includes("demoQueue"));
});

test("the four-file demo has current sign-in links, isolated drafts and matching inline script hashes",()=>{
  assert.deepEqual(Object.keys(files).sort(),["404.html","_headers","index.html","portfolio.html"]);
  assert.match(home,/id="baseline">null<\/script>/);
  assert.match(home,/New operation/);
  assert.match(home,/href="\?example=role">Operations</);
  assert.match(portfolio,/href="\/\?example=role">Operations</);
  for(const page of [home,portfolio]){
    assert(page.includes('class="demoLogin" href="https://workspace.learnrudi.com/" target="_blank" rel="noopener noreferrer"'));
    assert.doesNotMatch(page,/RUDI Workforce|RUDI Together|@learnrudi\.com|\/Users\//);
    const script=page.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
    const hash=createHash("sha256").update(script).digest("base64");
    assert(files._headers.includes("'sha256-"+hash+"'"));
  }
  assert(files._headers.includes("connect-src 'none'"));
});
