import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {checksum,fileKey} from "../storage.mjs";
import {createPlan} from "../../src/plan.mjs";

// Pages list small files by digest. All names, files and accounts are made up.
const small=(id,text,folder="")=>({id,title:id,folder,filename:id+".txt",data:btoa(text)});
const digest=text=>checksum(new TextEncoder().encode(text));
const snapshot=async res=>{
  assert.equal(res.status,200);
  return JSON.parse((await res.text()).split('id="baseline">')[1].split("</script>")[0]);
};
async function hosted(t,items){
  const w=await fixture(undefined,{shared:"guests"});
  t.after(w.dispose);
  const plan={...createPlan("Harbor","2027-01"),library:{folders:[],items}};
  const created=await w.send("/workspace/api",owner,{action:"save",plan});
  assert.equal(created.status,200);
  const {slug}=await created.json();
  const path="/workspace/plans/"+slug;
  const open=async()=>snapshot(await w.send(path));
  const save=(next,revision)=>w.send(path,owner,{plan:next,revision});
  const stored=async()=>JSON.parse((await w.db.prepare("SELECT document FROM projects WHERE slug=?").bind(slug).first()).document);
  const member=async(email,role,tabs)=>{
    await w.db.prepare("INSERT INTO members VALUES(?,?,?,1)").bind(slug,email,role).run();
    if(tabs)await w.db.prepare("INSERT INTO project_tab_access VALUES(?,?,NULL,?,1,'owner','now')").bind(slug,email,JSON.stringify(tabs)).run();
  };
  return {...w,slug,path,open,save,stored,member};
}

test("a page lists small files without their contents, and one missing file no longer blocks the plan",async t=>{
  const w=await hosted(t,[small("brief","Harbor brief"),small("notes","Harbor notes")]);
  const {plan}=await w.open();
  assert.deepEqual(plan.library.items,[
    {id:"brief",title:"brief",folder:"",filename:"brief.txt",digest:await digest("Harbor brief")},
    {id:"notes",title:"notes",folder:"",filename:"notes.txt",digest:await digest("Harbor notes")}]);
  await w.bucket.delete(fileKey(w.slug,await digest("Harbor notes")));
  assert.equal((await w.open()).plan.library.items.length,2);
  assert.equal(await (await w.send(w.path+"/files/brief")).text(),"Harbor brief");
  assert.equal((await w.send(w.path+"/files/notes")).ok,false);
  const all=await (await w.send(w.path+"/files")).json();
  assert.deepEqual(all,{files:[{id:"brief",digest:await digest("Harbor brief"),data:btoa("Harbor brief")}],missing:["notes"]});
});

test("opening a file needs the same access as the plan and its Library",async t=>{
  const w=await hosted(t,[small("brief","Harbor brief")]);
  const file=w.path+"/files/brief",all=w.path+"/files";
  const ok=await w.send(file);
  assert.match(ok.headers.get("content-disposition"),/^attachment/);
  assert.match(ok.headers.get("cache-control"),/no-store/);
  await w.member("reader@example.org","viewer",["library"]);
  await w.member("tasks@example.org","viewer",["tasks"]);
  assert.equal(await (await w.send(file,"reader@example.org")).text(),"Harbor brief");
  assert.equal((await w.send(file,"tasks@example.org")).status,404);
  assert.deepEqual(await (await w.send(all,"tasks@example.org")).json(),{files:[],missing:[]});
  for(const path of [file,all]){
    assert.equal((await w.send(path,"")).status,401);
    assert.equal((await w.send(path,"stranger@example.org")).status,403);
    assert.equal((await w.send(path,owner,{})).status,405);
  }
  assert.equal((await w.send(w.path+"/files/other")).status,404);
  assert.equal((await w.send(all+"/")).status,404);
  await w.db.prepare("UPDATE members SET enabled=0 WHERE email='reader@example.org'").run();
  assert.equal((await w.send(file,"reader@example.org")).status,403);
});

test("a save keeps listed files, stores new ones and can restore a removed one",async t=>{
  const w=await hosted(t,[small("brief","Harbor brief"),small("notes","Harbor notes")]);
  const {plan,edition}=await w.open();
  const before=await w.stored();
  const renamed=await w.save({...plan,name:"Harbor two"},edition);
  assert.equal(renamed.status,200);
  assert.deepEqual((await w.stored()).library,before.library);
  const added={...plan,library:{...plan.library,items:[...plan.library.items,small("map","Harbor map")]}};
  const second=await w.save(added,(await renamed.json()).revision);
  assert.equal(second.status,200);
  // Consume each save receipt before another fixture request can drain it.
  const {revision:addedRevision}=await second.json();
  assert.equal(await (await w.send(w.path+"/files/map")).text(),"Harbor map");
  assert.ok(!JSON.stringify(await w.stored()).includes('"data"'));
  const removed=await w.save({...plan,library:{...plan.library,items:[plan.library.items[1]]}},addedRevision);
  assert.equal(removed.status,200);
  const {revision:removedRevision}=await removed.json();
  assert.equal((await w.send(w.path+"/files/brief")).status,404);
  assert.equal((await w.save(plan,removedRevision)).status,200);
  assert.equal(await (await w.send(w.path+"/files/brief")).text(),"Harbor brief");
});

test("a save cannot list a file that this plan never stored",async t=>{
  const w=await hosted(t,[small("brief","Harbor brief")]);
  const other=await (await w.send("/workspace/api",owner,{action:"save",
    plan:{...createPlan("Other","2027-01"),library:{folders:[],items:[small("secret","Other plan")]}}})).json();
  assert.ok(await w.bucket.head(fileKey(other.slug,await digest("Other plan"))));
  const {plan,edition}=await w.open();
  const listing=(id,sum)=>({...plan,library:{...plan.library,items:[...plan.library.items,{id,title:id,folder:"",filename:id+".txt",digest:sum}]}});
  assert.equal((await w.save(listing("secret",await digest("Other plan")),edition)).status,400);
  assert.equal((await w.save(listing("bad","../"+"0".repeat(61)),edition)).status,400);
  assert.equal((await w.send("/workspace/api",owner,{action:"save",plan:listing("copy",await digest("Harbor brief"))})).status,422);
  // A large upload stays a large file. It cannot be listed as a small one.
  const bytes=new Uint8Array(1048577).fill(65),sum=await checksum(bytes);
  assert.equal((await w.send(w.path+"/uploads",owner,bytes,origin,"online",{digest:sum,revision:edition})).status,204);
  assert.equal((await w.save(listing("large",sum),edition)).status,400);
  assert.equal((await w.open()).edition,edition);
});

test("listed and new small files together stay within the 2 MiB that a portable copy can hold",async t=>{
  const big=letter=>letter.repeat(1000000);
  const w=await hosted(t,[small("one",big("a")),small("two",big("b"))]);
  const {plan,edition}=await w.open();
  const withItems=(...items)=>({...plan,library:{...plan.library,items:[...plan.library.items,...items]}});
  assert.equal((await w.save(withItems(small("three",big("c"))),edition)).status,400);
  assert.equal((await w.save(withItems({...plan.library.items[0],id:"again"}),edition)).status,400);
  assert.equal((await w.save(withItems(small("three","short")),edition)).status,200);
});

test("a contributor's schedule edit leaves every file alone, even one that is missing",async t=>{
  const w=await hosted(t,[small("brief","Harbor brief")]);
  await w.member("helper@example.org","contributor",["tasks","library"]);
  const {plan,edition}=await snapshot(await w.send(w.path,"helper@example.org"));
  await w.bucket.delete(fileKey(w.slug,await digest("Harbor brief")));
  const before=await w.stored();
  const task={id:"t1",kind:"work",name:"Survey",group:"Phase 1",assignee:"",lead:"",start:"2027-01-05",end:"2027-01-08",status:"Planned",needs:[],notes:""};
  const send=next=>w.send(w.path,"helper@example.org",{plan:next,revision:edition});
  assert.equal((await send({...plan,library:{...plan.library,items:[]}})).status,403);
  assert.equal((await send({...plan,tasks:[task]})).status,200);
  const after=await w.stored();
  assert.deepEqual(after.library,before.library);
  assert.equal(after.tasks.length,1);
});
