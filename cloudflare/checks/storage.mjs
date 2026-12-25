import test from "node:test";
import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
import {createPlan} from "../../src/plan.mjs";
import {decompose,hydrate} from "../storage.mjs";

// Made-up files. The bucket records how many reads overlap and which ones started.
async function saved(count){
  const items=Array.from({length:count},(_,i)=>({id:"file-"+i,title:"File "+i,filename:"file-"+i+".txt",data:btoa("Contents of file "+i)}));
  const {document,files}=await decompose({...createPlan("Harbor","2027-01"),library:{folders:[],items}},"harbor");
  return {items,document,files};
}
function bucket(files,delay=()=>5){
  const seen={open:0,most:0,started:[]};
  const step=async(key,value)=>{await wait(delay(key));return value};
  return {seen,async get(key){
    seen.started.push(key);
    seen.most=Math.max(seen.most,++seen.open);
    const bytes=await step(key,files.get(key));
    if(!bytes){seen.open--;return null}
    return {size:bytes.length,arrayBuffer:async()=>{const body=await step(key,bytes.slice().buffer);seen.open--;return body}};
  }};
}

test("a plan's files load several at a time, within the connection limit and in their saved order",async()=>{
  const {items,document,files}=await saved(20),keys=[...files.keys()];
  // Later files answer first, so finishing order can't pass for saved order.
  const store=bucket(files,key=>20-keys.indexOf(key));
  const plan=await hydrate(store,"harbor",document);
  assert.deepEqual(plan.library.items.map(({id,data})=>[id,data]),items.map(({id,data})=>[id,data]));
  assert.equal(store.seen.started.length,20);
  assert.ok(store.seen.most>1,"Files loaded one at a time");
  assert.ok(store.seen.most<=6,store.seen.most+" reads at once");
});

test("one missing or damaged file still refuses the plan, and no more reads start",async()=>{
  for(const damage of [files=>key=>files.delete(key),files=>key=>files.set(key,new TextEncoder().encode("Changed"))]){
    const {document,files}=await saved(40),keys=[...files.keys()];
    damage(files)(keys[2]);
    const store=bucket(files,key=>key===keys[2]?1:10);
    await assert.rejects(hydrate(store,"harbor",document),/Missing file|integrity/);
    await wait(60);
    assert.ok(store.seen.started.length<=12,store.seen.started.length+" reads started");
  }
});

test("a plan with no saved files reads nothing",async()=>{
  const store=bucket(new Map());
  const plan=createPlan("Harbor","2027-01");
  assert.deepEqual(await hydrate(store,"harbor",JSON.stringify(plan)),JSON.parse(JSON.stringify(plan)));
  assert.equal(store.seen.started.length,0);
});
