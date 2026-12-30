import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {reviewFiles,summarize} from "../review-baseline.mjs";

test("the standalone command refuses extra input without echoing it",()=>{
  const command=fileURLToPath(new URL("../review-baseline.mjs",import.meta.url));
  const {NODE_TEST_CONTEXT,...env}=process.env;
  const result=spawnSync(process.execPath,[command,"unexpected-private-input"],{env,encoding:"utf8",timeout:10000});
  assert.equal(result.status,1);
  assert.equal(result.stdout,"");
  assert.match(result.stderr,/Review baseline unavailable/);
  assert.doesNotMatch(result.stderr,/unexpected-private-input/);
});

const files=reviewFiles();
function summary(file,n=1){
  return {type:"test:summary",data:{file,success:true,
    counts:{tests:n,passed:n,failed:0,skipped:0,todo:0,cancelled:0}}};
}
function sample(){
  return [...files.map(file=>summary(file)),summary(undefined,files.length)];
}

test("the synthetic review covers nine areas with distinct existing suites and emits safe totals",async()=>{
  assert.equal(new Set(files).size,files.length);
  for(const file of files)assert.ok(existsSync(file));
  const events=sample();
  events.unshift({type:"test:stderr",data:{message:"private fixture text"}});
  events[1].data.error="private fixture text";
  const report=await summarize(events);
  assert.equal(report.complete,true);
  assert.equal(report.totals.passed,files.length);
  assert.deepEqual([...new Set(report.results.map(r=>r.area))].sort(),
    ["files","guests","isolation","mcpGrants","operations","recovery","redaction","signIn","tabSaves"]);
  const text=JSON.stringify(report);
  assert.ok(!text.includes("private fixture text")&&!text.includes(files[0]));
});

test("skips, planned tests, failures and cancellations stay visible even if the process succeeds",async()=>{
  for(const field of ["skipped","todo","failed","cancelled"]){
    const events=sample();
    for(const event of [events[0],events.at(-1)]){
      event.data.counts.passed--;
      event.data.counts[field]++;
    }
    const report=await summarize(events);
    assert.equal(report.complete,false);
    assert.equal(report.totals[field],1);
    assert.notEqual(report.results[0].status,"passed");
  }
});

test("missing, empty, repeated, unexpected and inconsistent summaries cannot certify coverage",async()=>{
  const events=sample();
  const missing=await summarize([...events.slice(1,-1),summary(undefined,files.length-1)]);
  assert.equal(missing.results[0].status,"missing");
  assert.equal(missing.complete,false);
  const empty=await summarize([summary(files[0],0),...events.slice(1,-1),summary(undefined,files.length-1)]);
  assert.equal(empty.complete,false);
  assert.equal((await summarize(events.slice(0,-1))).complete,false);
  assert.equal((await summarize([...events.slice(0,-1),summary(undefined,99)])).complete,false);
  await assert.rejects(summarize([events[0],...events]),/Unexpected/);
  await assert.rejects(summarize([summary("other.mjs"),...events]),/Unexpected/);
  events[0].data.counts.failed=-1;
  await assert.rejects(summarize(events),/Invalid test count/);
});
