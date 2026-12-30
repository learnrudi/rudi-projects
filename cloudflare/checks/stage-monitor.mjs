import assert from "node:assert/strict";
import test from "node:test";
import {mkdtempSync,realpathSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {collectStaging} from "../stage-monitor.mjs";
import {openMonitor} from "../monitor-store.mjs";
import {reorderMs} from "../monitor-events.mjs";

const run="a".repeat(32),release="b".repeat(20),build="c".repeat(40);
const expected={mode:"capture",run,release,build,expires:Date.now()+120_000};
function directory(t){
  const root=mkdtempSync(join(realpathSync(tmpdir()),"stage-events-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return join(root,"private");
}
function evidence(){
  const start=Date.now()-100;
  return {phase:"captured",run,build,release,events:Array.from({length:6},(_,i)=>({
    service:"workspace",route:"workspace-api",release,time:start+i,status:i<4?503:200,
    event:i<4?"workspace.failure":"workspace.probe",reference:String(i).padStart(32,"0")
  }))};
}

test("invalid staging evidence is rejected as a whole without logging or retry",async t=>{
  const dir=directory(t);
  for(const edit of [
    data=>data.run="d".repeat(32),data=>data.build="0".repeat(40),data=>data.phase="pair-accepted",
    data=>data.events.pop(),data=>data.events[5].email="private@example.org",
    data=>data.events[3].time=Date.now()+100000,data=>data.events[0].time=Date.now()-reorderMs,
    data=>data.events[5].reference=data.events[1].reference,data=>data.events[1].service="portal",
    data=>data.events[4].release="e".repeat(20),data=>data.events[4].status=204,
    data=>data.events[4].time=data.events[3].time,
  ]){
    let calls=0;
    const data=evidence();
    edit(data);
    await assert.rejects(collectStaging(dir,expected,async()=>{
      calls++;
      return Response.json(data,{headers:{"Cache-Control":"no-store"}});
    }),{message:"Staging evidence incomplete. Hold for review without replay."});
    assert.equal(calls,1);
  }
  const store=openMonitor(dir,run,()=>Date.now()+reorderMs);
  try{assert.deepEqual([...store.readCapture()],[])}
  finally{store.close()}
});

test("collector refuses email mode before requesting and will not follow redirects",async t=>{
  const dir=directory(t);
  let calls=0;
  const redirect=async()=>{calls++;return Response.redirect("https://example.org/")};
  for(const edit of [{mode:"email"},{expires:0},{release:"bad"}])
    await assert.rejects(collectStaging(dir,{...expected,...edit},redirect),/Hold for review/);
  assert.equal(calls,0);
  await assert.rejects(collectStaging(dir,expected,redirect),/Hold for review/);
  assert.equal(calls,1);
});
