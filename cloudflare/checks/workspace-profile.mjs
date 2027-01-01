import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {examplePlans} from "../../scripts/examples.mjs";

const site="https://workspace.learnrudi.com";
const staff="staff@example.org";
async function setup(t){
  const w=await fixture(undefined,{shared:"guests"});
  t.after(w.dispose);
  const api=(body,email=owner,from=site,aud="online")=>w.send("/workspace/api",email,body,from,aud,undefined,undefined,site);
  return {w,api};
}

test("The new origin serves only authenticated workspace routes and preserves legacy sign-in",async t=>{
  const {w,api}=await setup(t);
  const get=(path,user=owner)=>w.send(path,user,undefined,site,"online",undefined,undefined,site);
  for(const route of ["/workspace","/workspace/"]){
    const redirect=await get(route);
    assert.equal(redirect.status,302);
    assert.equal(redirect.headers.get("location"),"/");
  }
  const marker="?__cf_access_message=membership_restricted";
  assert.equal((await get("/workspace"+marker)).headers.get("location"),"/"+marker);
  assert.equal((await get("/"+marker)).status,200);
  assert.equal((await get("/workspace?next=https://outside.org")).status,404);
  assert.equal((await get("/")).status,200);
  const branded="/workspace/save/demo";
  assert.equal((await get(branded)).status,200);
  assert.equal((await get(branded,"")).status,401);
  assert.equal((await get(branded,"guest@outside.org")).status,403);
  assert.equal((await get(branded+"?origin=https://elsewhere.example")).status,404);
  assert.equal((await w.send(branded,owner)).status,404);
  for(const aud of ["guests","pilot"])
    assert.equal((await w.send(branded,owner,undefined,site,aud,undefined,undefined,site)).status,401);
  assert.equal((await get("/","")).status,401);
  assert.equal((await get("/projects/building-rudi-projects")).status,404);
  assert.equal((await get("/shared/api")).status,404);
  assert.equal((await get("/","guest@outside.org")).status,403);
  assert.equal((await api({action:"profile"},owner,origin)).status,403);
  for(const aud of ["guests","pilot"])assert.equal((await api({action:"profile"},owner,site,aud)).status,401);
  assert.equal((await w.send("/workspace",owner)).status,200);
});

test("Display cards are account private and cannot overwrite a concurrent save or grant access",async t=>{
  const {api,w}=await setup(t);
  const card={action:"saveProfile",version:0,name:"Sam Lee",title:"Operations",photo:""};
  const read=async email=>(await api({action:"profile"},email)).json();
  assert.equal((await api({...card,email:staff})).status,400);
  assert.equal((await api({...card,role:"owner"})).status,400);
  assert.equal((await api({...card,photo:"data:image/svg+xml,test"})).status,400);
  assert.equal((await api({...card,name:" "})).status,400);
  assert.equal((await api(card)).status,200);
  assert.equal((await api(card)).status,409);
  assert.equal((await read(owner)).name,card.name);
  assert.equal((await read(staff)).name,"");
  assert.equal((await api({...card,version:1,title:"Engineering"})).status,200);
  assert.equal((await api({...card,version:1})).status,409);
  assert.equal((await read(owner)).title,"Engineering");
  assert.equal((await w.db.prepare("SELECT count(*) n FROM members").first()).n,0);
});

test("Only confirmed, active links group assignments within authorized plans",async t=>{
  const {api,w}=await setup(t);
  const [plan]=examplePlans();
  const list=async()=>(await (await api({action:"list",dashboard:true})).json()).plans;
  for(const name of ["East","West"])assert.equal((await api({action:"save",plan:{...plan,name}})).status,200);
  const before=await list();
  assert.equal(before.length,2);
  const sam=p=>p.team.find(m=>m.name==="Sam Lee");
  assert(before.every(p=>!sam(p).identity&&!p.me));
  for(const p of before){
    assert.equal((await api({action:"linkSelf",slug:p.slug,member:"Sam Lee",planRevision:p.planRevision})).status,200);
  }
  const linked=await list();
  assert(sam(linked[0]).identity);
  assert.equal(sam(linked[0]).identity,sam(linked[1]).identity);
  assert(!JSON.stringify(linked).includes(owner));
  await w.db.prepare("UPDATE members SET enabled=0 WHERE project=? AND email=?").bind(before[0].slug,owner).run();
  assert.equal((await list()).length,1);
});

const privateSite="https://rudi.learnrudi.com";
const entry="/workspace";
const at=(w,site,path,body,email=owner,aud="online",from=site)=>w.send(path,email,body,from,aud,undefined,undefined,site);

test("RUDI path serves only Workspace and requires the existing sign-in and same origin",async t=>{
  const {w}=await setup(t);
  const get=(path,email,aud)=>at(w,privateSite,path,undefined,email,aud);
  for(const path of [entry,entry+"/save",entry+"/save/demo",entry+"/import"]){
    assert.equal((await get(path)).status,200);
    assert.equal((await get(path,"")).status,401);
    assert.equal((await get(path,"guest@outside.org")).status,403);
    for(const aud of ["guests","pilot"])assert.equal((await get(path,owner,aud)).status,401);
  }
  const retry=await get(entry,"");
  assert.match(await retry.text(),/href="\/workspace"/);
  for(const suffix of ["","?__cf_access_message=membership_restricted"]){
    const slash=await get(entry+"/"+suffix);
    assert.equal(slash.status,302);
    assert.equal(slash.headers.get("location"),entry+suffix);
    assert.equal((await get(entry+suffix)).status,200);
  }
  for(const path of ["/","/workspace-other","/workspace?next=/","/projects/alpha","/shared/api","/s"])
    assert.equal((await get(path)).status,404);
  for(const other of ["https://other.learnrudi.com","http://rudi.learnrudi.com",privateSite+":8443"])
    assert.equal((await at(w,other,entry)).status,404);
  for(const [target,from] of [[site,privateSite],[privateSite,site],[privateSite,origin]])
    assert.equal((await at(w,target,entry+"/api",{action:"profile"},owner,"online",from)).status,403);
  for(const demo of ["https://demo.workspace.learnrudi.com","https://rudi-projects-demo.pages.dev"]){
    assert.equal((await at(w,demo,entry)).status,404);
    for(const target of [site,privateSite])
      assert.equal((await at(w,target,entry+"/api",{action:"list"},owner,"online",demo)).status,403);
  }
  const customer=await fixture(undefined,{customer:"example"});
  t.after(customer.dispose);
  assert.equal((await at(customer,privateSite,entry)).status,404);
});

test("one plan, revision and membership are shared by both private addresses",async t=>{
  const {w,api}=await setup(t);
  const [plan]=examplePlans();
  const {slug}=await (await api({action:"save",plan})).json();
  const path=entry+"/plans/"+slug;
  async function open(host){
    const response=await at(w,host,path);
    assert.equal(response.status,200);
    return JSON.parse((await response.text()).split('id="baseline">')[1].split("</script>")[0]);
  }
  const previous=await open(site);
  const current=await open(privateSite);
  assert.deepEqual(current,previous);
  const files=async host=>(await at(w,host,path+"/files")).json();
  assert.deepEqual(await files(privateSite),await files(site));
  const change={revision:current.edition,plan:{...current.plan,name:"Updated from RUDI"}};
  assert.equal((await at(w,privateSite,path,change)).status,200);
  const updated=await open(site);
  assert.equal(updated.plan.name,change.plan.name);
  assert.notEqual(updated.edition,previous.edition);
  assert.equal((await at(w,site,path,change)).status,409);
  assert.equal((await at(w,site,path,{plan:previous.plan,revision:updated.edition})).status,200);
  assert.equal((await open(privateSite)).plan.name,previous.plan.name);
  await w.db.prepare("UPDATE members SET enabled=0 WHERE project=? AND email=?").bind(slug,owner).run();
  for(const home of [site,privateSite,origin]){
    assert.equal((await at(w,home,path)).status,403);
    assert.equal((await at(w,home,path,change)).status,403);
    assert.equal((await at(w,home,path+"/files")).status,403);
  }
});
