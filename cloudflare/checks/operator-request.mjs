import test from "node:test";
import assert from "node:assert/strict";
import {operatorRequest} from "../operator-request.mjs";

const address="https://test.example/shared/api";
const failure=()=>new DOMException("timeout","TimeoutError");

test("a timed out sign-in check retries once with a fresh deadline and still presents the actual redirect",async()=>{
  const calls=[];
  const redirect=Response.redirect("https://test.example/login",302);
  const response=await operatorRequest(address,{redirect:"manual"},async(url,options)=>{
    calls.push(options);
    assert.equal(url,address);
    assert.equal(options.redirect,"manual");
    if(calls.length===1)throw failure();
    return redirect;
  });
  assert.equal(response,redirect);
  assert.equal(calls.length,2);
  assert.notEqual(calls[0].signal,calls[1].signal);
});

test("an interrupted GET retries at most once, and a rejection never retries",async()=>{
  let attempts=0;
  const issue=new TypeError("disconnected",{cause:{code:"UND_ERR_SOCKET"}});
  await assert.rejects(operatorRequest(address,{method:"GET"},async()=>{attempts++;throw issue}),issue);
  assert.equal(attempts,2);
  const denied=await operatorRequest(address,{},async()=>{attempts++;return new Response(null,{status:403})});
  assert.equal(denied.status,403);
  assert.equal(attempts,3);
  await assert.rejects(operatorRequest(address,{},async()=>{attempts++;throw Error("bad policy")}),/bad policy/);
  assert.equal(attempts,4);
});

test("a gateway error permits one GET retry and never repeats a write",async()=>{
  for(const method of ["GET","POST"]){
    let attempts=0;
    const result=await operatorRequest(address,{method},async()=>{attempts++;return new Response("Unavailable",{status:503})});
    assert.equal(result.status,503);
    assert.equal(attempts,method==="GET"?2:1);
  }
});

test("a slow Worker upload gets a longer deadline without retrying or logging the URL",async t=>{
  const deadlines=[];
  t.mock.method(AbortSignal,"timeout",ms=>{
    deadlines.push(ms);
    return new AbortController().signal;
  });
  const stop=async()=>{throw failure()};
  await assert.rejects(operatorRequest(address,{method:"POST",body:new FormData()},stop),
    {name:"TimeoutError",message:"Worker upload timed out after 180 seconds"});
  await assert.rejects(operatorRequest(address,{method:"POST",body:"{}"},stop),
    {name:"TimeoutError",message:"Cloudflare API POST timed out after 30 seconds"});
  assert.deepEqual(deadlines,[180000,30000]);
});

test("a timeout cannot repeat a deployment, database call or policy change",async()=>{
  for(const method of ["POST","PUT","PATCH","DELETE"]){
    let attempts=0;
    await assert.rejects(operatorRequest(address,{method},async()=>{attempts++;throw failure()}),{name:"TimeoutError"});
    assert.equal(attempts,1);
  }
});

test("only Worker code reads receive the upload deadline through body consumption",async t=>{
  const deadlines=[];
  t.mock.method(AbortSignal,"timeout",ms=>{
    deadlines.push(ms);
    return new AbortController().signal;
  });
  const root="https://api.cloudflare.com/client/v4/accounts/fixture/workers/";
  const download=root+"scripts/web",modules=root+"workers/id/versions/version?include=modules";
  const respond=async()=>new Response("module");
  const opt={method:"GET",redirect:"error"};
  for(const url of [download,modules,download+"/versions",download+"/deployments",modules.split("?")[0],
    download.replace("api.cloudflare.com","other.example"),root+"scripts/web?view=metadata"]){
    const response=await operatorRequest(url,opt,respond);
    assert.equal(await response.text(),"module");
  }
  await operatorRequest(download,{...opt,method:"POST"},respond);
  await operatorRequest(download,{redirect:"manual"},respond);
  assert.deepEqual(deadlines,[180000,180000,30000,30000,30000,30000,30000,30000,30000]);
  let reads=0;
  await assert.rejects(operatorRequest(download,opt,async()=>{reads++;throw failure()}),
    {name:"TimeoutError",message:"Worker download timed out after 180 seconds"});
  assert.equal(reads,2);
});
