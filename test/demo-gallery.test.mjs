import assert from "node:assert/strict";
import test from "node:test";
import {createHash} from "node:crypto";
import {demoFiles} from "../scripts/package-demo.mjs";
import {build} from "../scripts/package.mjs";
import {decodePlan,encodePlan} from "../src/plan.mjs";

const files=demoFiles();
const home=files["index.html"];
const portfolio=files["portfolio.html"];
const dashboard=files["workspace.html"];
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

test("the public dashboard, editor and Gantt have current sign-in links, isolated drafts and matching inline script hashes",()=>{
  assert.deepEqual(Object.keys(files).sort(),["404.html","_headers","index.html","portfolio.html","workspace.html"]);
  assert.match(home,/id="baseline">null<\/script>/);
  assert.match(home,/New operation/);
  assert.match(home,/href="\?example=role">Operations</);
  assert.deepEqual(JSON.parse(dashboard.match(/id="exampleData">([^<]+)<\/script>/)[1]),samples);
  assert.match(home,/location.replace\("\/workspace"\+location.hash\)/);
  assert.doesNotMatch(dashboard,/workspace\/api|\/cdn-cgi\/access\/login|fetch\(/);
  assert(!dashboard.includes("Signed in through Cloudflare Access</p>"));
  for(const page of [home,portfolio,dashboard]){
    assert(page.includes('class="demoLogin" href="https://workspace.learnrudi.com/" target="_blank" rel="noopener noreferrer"'));
    assert.doesNotMatch(page,/RUDI Workforce|RUDI Together|@learnrudi\.com|\/Users\//);
    const scripts=[...page.matchAll(/<script(?: type="module")?>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length,page===home?2:1);
    for(const [,script] of scripts){
      const hash=createHash("sha256").update(script).digest("base64");
      assert(files._headers.includes("'sha256-"+hash+"'"));
    }
  }
  assert(files._headers.includes("connect-src 'none'"));
});

test("the branded static build isolates its save handoff and contains the same public samples",()=>{
  const branded=demoFiles({branded:true});
  const page=branded["index.html"];
  assert.match(branded._headers,/Cache-Control: public, no-cache, no-transform\n/);
  assert.match(files._headers,/Cache-Control: no-cache\n/);
  assert(branded._headers.includes("connect-src 'none'"));
  assert.deepEqual(Object.keys(branded).filter(name=>name in files),Object.keys(files));
  assert.ok(branded["archwell.html"]&&branded["blavity.html"]);
  assert.equal(branded["portfolio.html"],portfolio);
  assert.equal(branded["workspace.html"],dashboard);
  assert.equal(branded["404.html"],files["404.html"]);
  assert(page.includes('location.origin==="https://demo.workspace.learnrudi.com"'));
  assert(page.includes('window.open(workspaceAPI+"/save/demo",'));
  assert(!page.includes("rudi-projects-demo.pages.dev"));
  assert(!home.includes("demo.workspace.learnrudi.com"));
  const restored=page.replace("demo.workspace.learnrudi.com","rudi-projects-demo.pages.dev")
    .replace('workspaceAPI+"/save/demo"','workspaceAPI+"/save"');
  assert.ok(restored===home);
  const script=page.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const hash=createHash("sha256").update(script).digest("base64");
  assert(branded._headers.includes("'sha256-"+hash+"'"));
});
