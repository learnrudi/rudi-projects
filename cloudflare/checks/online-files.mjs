import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {pdfAsset} from "../../src/pdf-assets.mjs";
import {checksum} from "../storage.mjs";
import {createPlan,validatePlan,onlineFileLimit} from "../../src/plan.mjs";

async function planWithUploads(t){
  const w=await fixture(undefined,{shared:"guests"});
  t.after(w.dispose);
  const plan=createPlan("Sample","2027-01");
  const {slug}=await (await w.send("/workspace/api",owner,{action:"save",plan})).json();
  const path="/workspace/plans/"+slug;
  const links=path+"/file-links";
  const {revision}=await (await w.send(links)).json();
  const upload=(body,digest,email=owner,rev=revision,source=origin)=>
    w.send(path+"/uploads",email,body,source,"online",{digest,revision:rev});
  const save=(doc,rev=revision)=>w.send(path,owner,{plan:doc,revision:rev});
  return {...w,plan,slug,path,links,revision,upload,save};
}
const item=(bytes,digest)=>({filename:"Brief.pptx",storedBytes:bytes.length,digest,
  id:"deck",title:"Training",folder:"Demo"});

test("50 MiB presentation streams to private R2, stays out of saves and downloads through a scoped anonymous link",async t=>{
  const {plan,db,path,send,upload,save,links,visit}=await planWithUploads(t);
  const bytes=new Uint8Array(onlineFileLimit).fill(75);
  const digest=await checksum(bytes);
  assert.equal((await upload(bytes,digest)).status,204);
  const deck=item(bytes,digest);
  plan.library={folders:["Demo"],items:[deck]};
  const saved=await save(plan);
  assert.equal(saved.status,200);
  const html=await (await send(path)).text();
  assert.ok(html.length<1000000);
  const requestEngine=email=>send(path,email,undefined,origin,"online",undefined,"application/vnd.rudi.pdf-engine");
  const library=await requestEngine(owner);
  assert.match(library.headers.get("content-type"),/^application\/vnd\.rudi\.pdf-engine/);
  assert.ok(await library.text()===pdfAsset);
  assert.equal((await requestEngine("unauthorized@example.org")).status,403);
  assert.ok(html.includes('"storedBytes":52428800'));
  const edited=await save({...plan,name:"Revised"},(await saved.json()).revision);
  assert.equal(edited.status,200);
  const {revision}=await edited.json();
  await db.prepare("INSERT INTO library_delivery VALUES(1,'verified')").run();
  const result=await send(links,owner,{action:"create",days:7,revision,folder:"Demo"});
  assert.equal(result.status,201);
  const {url,id}=await result.json();
  const token=new URL(url).hash.slice(1);
  const download=await visit("/s",{token,index:0});
  assert.equal(download.status,200);
  assert.equal(await checksum(await download.arrayBuffer()),digest);
  assert.equal((await send(links,owner,{action:"revoke",id})).status,200);
  assert.equal((await visit("/s",{token,index:0})).status,404);
  const full=count=>({...plan,library:{folders:["Demo"],items:Array.from({length:count},(_,i)=>({...deck,id:"doc"+i}))}});
  assert.equal(validatePlan(full(10)).library.items.length,10);
  assert.throws(()=>validatePlan(full(11)),/500 MiB/);
  assert.throws(()=>validatePlan({...plan,library:{folders:["Demo"],items:[{...deck,storedBytes:onlineFileLimit+1}]}}),/Invalid online/);
});

test("raw uploads enforce ownership, origin, size, revision, checksums and project membership before download",async t=>{
  const {plan,slug,db,path,send,upload,save,bucket}=await planWithUploads(t);
  // Denials and duplicate uploads can return before reading the body. Keep it
  // small so the local HTTP client sees the status before the socket closes.
  // The separate 50 MiB test exercises the full streaming path.
  const bytes=new Uint8Array(2048).fill(88);
  const digest=await checksum(bytes);
  const deck=item(bytes,digest);
  plan.library={folders:["Demo"],items:[deck]};
  assert.equal((await send("/workspace/api",owner,{action:"save",plan})).status,422);
  assert.equal((await save(plan)).status,400);
  assert.equal((await upload(bytes,digest,"")).status,401);
  assert.equal((await upload(bytes,digest,"viewer@example.org")).status,403);
  assert.equal((await upload(bytes,digest,owner,"stale")).status,409);
  assert.equal((await upload(bytes,digest,owner,undefined,"https://untrusted.example")).status,403);
  assert.equal((await upload(new Uint8Array(0),digest)).status,413);
  assert.equal((await upload(bytes,"0".repeat(64))).ok,false);
  assert.equal((await bucket.list()).objects.length,0);
  assert.equal((await upload(bytes,digest)).status,204);
  assert.equal((await upload(bytes,digest)).status,204);
  deck.storedBytes--;
  assert.equal((await save(plan)).status,400);
  deck.storedBytes++;
  const result=await save(plan);
  assert.equal(result.status,200);
  const {revision}=await result.json();
  const file=path+"/files/deck";
  assert.equal((await send(file,"")).status,401);
  assert.equal((await send(file,"viewer@example.org")).status,403);
  assert.equal((await send(file,owner,{})).status,405);
  assert.equal((await send(path+"/files/missing")).status,404);
  assert.equal(await checksum(await (await send(file)).arrayBuffer()),digest);
  const guest="partner@example.net";
  const guestPath=file.replace("/workspace/","/shared/");
  const read=()=>send(guestPath,guest,undefined,origin,"guests");
  await db.prepare("INSERT INTO members VALUES(?,?,'viewer',1)").bind(slug,guest).run();
  await db.prepare("INSERT INTO workspace_invites VALUES(?,?,'code','viewer','accepted',0)").bind(slug,guest).run();
  await db.prepare("INSERT INTO project_tab_access VALUES(?,?,NULL,?,1,'owner','now')").bind(slug,guest,'["library"]').run();
  assert.equal(await checksum(await (await read()).arrayBuffer()),digest);
  await db.prepare("UPDATE project_tab_access SET tabs='[\"tasks\"]',revision=2").run();
  assert.equal((await read()).status,404);
  await db.prepare("UPDATE workspace_invites SET state='revoked'").run();
  assert.equal((await read()).status,403);
  const remove=await save({...plan,library:undefined},revision);
  assert.equal(remove.status,200);
  assert.equal((await send(file)).status,404);
});
