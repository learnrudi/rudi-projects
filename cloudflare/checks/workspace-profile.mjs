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