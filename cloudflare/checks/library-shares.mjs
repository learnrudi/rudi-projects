import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {createPlan} from "../../src/plan.mjs";
import {fileHost} from "../library-shares.mjs";

const upload=(id,title,folder="Demo")=>({id,title,folder,filename:title+".txt",data:btoa(id+" contents")});
async function setup(t,enable=true){
  const worker=await fixture();
  t.after(worker.dispose);
  const {send,db,visit}=worker;
  const plan=createPlan("Internal kickoff","2027-01");
  plan.library={folders:["Demo","Internal","Empty"],items:[
    upload("one","Welcome"),upload("two","Résumé"),upload("private","Costs","Internal"),
    {id:"link",title:"CRM",url:"https://example.com/secret",folder:"Demo"}
  ]};
  const created=await send("/workspace/api",owner,{action:"save",plan});
  assert.equal(created.status,200);
  const {slug}=await created.json();
  const path="/workspace/plans/"+slug;
  const api=path+"/file-links";
  if(enable)await db.prepare("INSERT INTO library_delivery VALUES(1,'verified')").run();
  const state=async()=> (await send(api)).json();
  let {revision}=await state();
  const create=(scope,user=owner)=>send(api,user,{action:"create",revision,days:7,...scope});
  async function share(scope,user=owner){
    const response=await create(scope,user);
    assert.equal(response.status,201);
    const {url,id}=await response.json();
    const link=new URL(url);
    assert.equal(link.origin,"https://"+fileHost);
    assert.equal(link.pathname,"/s");
    const token=link.hash.slice(1);
    assert.match(token,/^[0-9a-f]{64}$/);
    return {id,token,open:index=>visit("/s",{token,index})};
  }
  async function save(){
    const response=await send(path,owner,{revision,plan});
    assert.equal(response.status,200);
    revision=(await response.json()).revision;
  }
  return {...worker,plan,slug,path,api,state,create,share,save};
}

test("anonymous folder and document links expose only approved uploads, never the editor or credentials",async t=>{
  const {send,state,visit,db,path,share}=await setup(t);
  const page=await visit("/s");
  assert.equal(page.status,200);
  assert.match(page.headers.get("content-security-policy"),/script-src 'sha256-/);
  assert.doesNotMatch(await page.text(),/Internal kickoff|id="baseline"|Costs/);
  for(const denied of [path,"/workspace","/projects/example","/s?any","/s/","/s/anything",path+"/file-links"])
    assert.equal((await visit(denied)).status,404);
  assert.equal((await send("/s")).status,404);
  const folder=await share({folder:"Demo"});
  const doc=await share({file:"two",days:1});
  const meta=await folder.open();
  assert.match(meta.headers.get("cache-control"),/no-store/);
  const {expires,...details}=await meta.json();
  assert.ok(expires>Date.now()+6*86400000);
  assert.deepEqual(details,{folder:"Demo",files:[{title:"Welcome",filename:"Welcome.txt"},{title:"Résumé",filename:"Résumé.txt"}]});
  assert.equal(await (await folder.open(0)).text(),"one contents");
  assert.equal((await (await doc.open()).json()).files.length,1);
  const file=await doc.open(0);
  assert.match(file.headers.get("content-disposition"),/^attachment;.*R%C3%A9sum%C3%A9.txt/);
  assert.equal(file.headers.get("content-type"),"application/octet-stream");
  assert.equal(await file.text(),"two contents");
  for(const index of [null,1,1.1,-1,"0","private",{}])assert.equal((await doc.open(index)).status,404);
  for(const body of [{},{token:"x".repeat(64)},{token:"0".repeat(64)},{token:doc.token,pad:"x".repeat(300)}])
    assert.equal((await visit("/s",body)).status,404);
  assert.equal((await visit("/s",{token:doc.token},origin)).status,404);
  const saved=await state();
  assert.equal(saved.links.length,2);
  assert.ok(!JSON.stringify(saved).includes(doc.token));
  for(const table of ["projects","library_shares","workspace_activity"]){
    const {results}=await db.prepare("SELECT * FROM "+table).all();
    assert.ok(!JSON.stringify(results).includes(doc.token));
  }
});

test("only the current online owner may issue or revoke, with a matching saved revision and destination",async t=>{
  const {create,state,api,send,slug,db,path}=await setup(t,false);
  assert.equal((await state()).enabled,false);
  assert.equal((await create({file:"one"})).status,409);
  await db.prepare("INSERT INTO library_delivery VALUES(1,'verified')").run();
  for(const role of ["contributor","viewer","owner"]){
    const email=role+"2@example.org";
    await db.prepare("INSERT INTO members VALUES(?,?,?,1)").bind(slug,email,role).run();
    assert.equal((await send(api,email)).status,403);
    assert.equal((await create({file:"one"},email)).status,403);
    assert.doesNotMatch(await (await send(path,email)).text(),/data-file-links="owner"/);
  }
  assert.equal((await send(api,"")).status,401);
  assert.equal((await send(api,owner,undefined,origin,"pilot")).status,401);
  assert.equal((await send(api,owner,{},"https://elsewhere.test")).status,403);
  assert.equal((await create({file:"one",revision:"stale"})).status,409);
  for(const scope of [{},{folder:""},{folder:"Empty"},{file:"link"},{file:"bad"},{file:"one",folder:"Demo"},{file:"one",days:0}])
    assert.equal((await create(scope)).status,400);
  assert.equal((await state()).links.length,0);
});

test("an existing link never grows and changes permanently retire affected links only",async t=>{
  const {share,plan,save,state}=await setup(t);
  const demo=await share({folder:"Demo"});
  const single=await share({file:"one"});
  const renamed=await share({file:"private"});
  plan.library.items[2].title="Revised costs";
  plan.library.items.push(upload("late","Unreviewed"));
  await save();
  assert.equal((await renamed.open()).status,404);
  assert.equal((await (await demo.open()).json()).files.length,2);
  assert.equal((await demo.open(2)).status,404);
  plan.library.items[1].folder="Internal";
  await save();
  plan.library.items[1].folder="Demo";
  await save();
  assert.equal((await demo.open(0)).status,404);
  assert.equal((await single.open(0)).status,200);
  plan.library.items[0].data=btoa("new content");
  await save();
  assert.equal((await single.open()).status,404);
  const next=await share({file:"one"});
  plan.library.items.shift();
  await save();
  assert.equal((await next.open(0)).status,404);
  assert.deepEqual((await state()).links,[]);
});

test("changing the configured owner retires old file links even when the issuer remains an enabled owner",async t=>{
  const {db,slug,share,changeOwner}=await setup(t);
  const next="next@example.org";
  await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,next).run();
  const old=await share({file:"one"});
  assert.equal((await old.open()).status,200);
  assert.equal(await (await old.open(0)).text(),"one contents");

  const current=await changeOwner(next);
  const issuer=await current.prepare(`SELECT m.role,m.enabled,s.revoked FROM library_shares s
    JOIN members m ON m.project=s.project AND m.email=s.owner WHERE s.id=? AND s.owner=?`)
    .bind(old.id,owner).first();
  assert.deepEqual(issuer,{role:"owner",enabled:1,revoked:null});
  assert.equal((await old.open()).status,404);
  assert.equal((await old.open(0)).status,404);

  const control=await share({file:"one"},next);
  assert.equal((await control.open()).status,200);
  assert.equal(await (await control.open(0)).text(),"one contents");
});

test("recheck revocation, expiration, membership, plan status and R2 integrity on download",async t=>{
  const {api,share,db,slug,send,bucket}=await setup(t);
  const first=await share({file:"one"});
  const input={action:"revoke",id:first.id};
  assert.equal((await send(api,"other@example.org",input)).status,403);
  assert.equal((await first.open()).status,200);
  assert.equal((await send(api,owner,input)).status,200);
  assert.equal((await first.open(0)).status,404);
  const second=await share({file:"two"});
  await db.prepare("UPDATE library_shares SET expires=0 WHERE id=?").bind(second.id).run();
  assert.equal((await second.open()).status,404);
  const live=await share({folder:"Demo"});
  await db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(slug).run();
  assert.equal((await live.open(0)).status,404);
  await db.prepare("UPDATE members SET enabled=1 WHERE project=?").bind(slug).run();
  const row=await db.prepare("SELECT files FROM library_shares WHERE id=?").bind(live.id).first();
  const key="projects/"+slug+"/files/"+JSON.parse(row.files)[0].digest;
  await bucket.put(key,"damaged");
  assert.equal((await live.open(0)).status,404);
  await bucket.delete(key);
  assert.equal((await live.open(0)).status,404);
  await db.prepare("UPDATE projects SET active=0 WHERE slug=?").bind(slug).run();
  assert.equal((await live.open(1)).status,404);
});

test("250 workspace plans keep identical folder names, filenames and IDs in separate R2 prefixes",async t=>{
  const {send,db,bucket,visit,api,share}=await setup(t);
  const urls=[];
  for(let n=1;n<250;n++){
    const plan=createPlan("Partner "+n,"2027-01");
    plan.library={folders:["Demo"],items:[{...upload("one","Welcome"),data:btoa("Plan "+n)}]};
    const created=await send("/workspace/api",owner,{action:"save",plan});
    assert.equal(created.status,200);
    const {slug}=await created.json();
    urls.push("/workspace/plans/"+slug+"/file-links");
  }
  const dashboard=await (await send("/workspace/api",owner,{action:"list"})).json();
  assert.equal(dashboard.plans.length,250);
  const {objects}=await bucket.list();
  assert.equal(new Set(objects.map(o=>o.key.split("/")[1])).size,250);
  const original=await share({file:"one"});
  for(const n of [1,125,249]){
    const endpoint=urls[n-1];
    const {revision,links}=await (await send(endpoint)).json();
    assert.deepEqual(links,[]);
    const {url,id}=await (await send(endpoint,owner,{action:"create",folder:"Demo",days:30,revision})).json();
    const token=new URL(url).hash.slice(1);
    assert.equal((await send(api,owner,{action:"revoke",id})).status,409);
    assert.equal(await (await visit("/s",{token,index:0})).text(),"Plan "+n);
    assert.equal((await visit("/s",{token,index:1})).status,404);
  }
  assert.equal(await (await original.open(0)).text(),"one contents");
  const rows=await db.prepare("EXPLAIN QUERY PLAN SELECT project FROM library_shares WHERE token_hash=?").bind("test").all();
  assert.ok(rows.results.some(row=>row.detail.includes("INDEX")));
});
