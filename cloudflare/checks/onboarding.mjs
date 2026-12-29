import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner} from "../workspace-fixture.mjs";
import {customerDraft} from "../onboarding.mjs";
import {prepare} from "../request.mjs";
import {fleet} from "../release-fixture.mjs";

const draft={version:1,client:"Sample Studio",project:"Outreach",mode:"campaign",month:"2027-01"};
const input={...draft,action:"create",companySubdomain:"sample-studio",initiativeType:"campaign",owner,ownerName:"Owner"};

test("onboarding accepts only setup fields and preview matches the exact customer launch",()=>{
  const {host,worker}=customerDraft(draft);
  const request=prepare(input,owner);
  assert.equal(request.target.host,host);
  assert.equal(request.target.worker,worker);
  assert.equal(request.plan.type,"campaign");
  assert.deepEqual(request.members,[{email:owner,role:"owner"}]);
  for(const extra of [{owner},{members:[]},{host:"example.org"},{mode:"admin"},{month:"2027-14"}])
    assert.throws(()=>customerDraft({...draft,...extra}));
  for(const client of ["Workspace","Workspace MCP","Mail","Rudi Online","Other Projects","xn--test"]){
    assert.throws(()=>customerDraft({...draft,client}));
    assert.throws(()=>prepare({...input,client,companySubdomain:client.toLowerCase().replaceAll(" ","-")},owner));
  }
  for(const patch of [{companySubdomain:"other"},{initiativeType:"role"},{action:"portal"}])
    assert.throws(()=>prepare({...input,...patch},owner));
});

test("customer campaign opens at the short address and persists outreach without losing access checks",async t=>{
  const {db,send,dispose}=await fixture(undefined,{customer:"sample-studio"});
  t.after(dispose);
  const {plan,target}=prepare(input,owner);
  const site="https://"+target.host,path="/projects/"+target.slug;
  const visit=(route,email=owner,body)=>send(route,email,body,site,"pilot",null,null,site);
  await db.prepare("INSERT INTO projects(slug,client,revision,active,document) VALUES (?,?,?,1,?)")
    .bind(target.slug,target.client,"start",JSON.stringify(plan)).run();
  await db.prepare("INSERT INTO members VALUES (?,?,'owner',1)").bind(target.slug,owner).run();
  assert.equal((await visit("/","")).status,401);
  assert.equal((await visit("/","other@example.org")).status,403);
  await db.prepare("INSERT INTO members VALUES (?,?,'viewer',1)").bind(target.slug,"reader@example.org").run();
  await db.prepare("INSERT INTO project_tab_access VALUES (?,?,NULL,'[]',1,'owner','date')")
    .bind(target.slug,"reader@example.org").run();
  assert.equal((await visit("/","reader@example.org")).status,403);
  assert.equal((await visit(path,"reader@example.org")).status,403);
  assert.equal((await visit("/?next=other")).status,404);
  assert.equal((await visit("/workspace")).status,404);
  const home=await visit("/");
  assert.equal(home.status,302);
  assert.equal(home.headers.get("location"),path);
  assert.match(home.headers.get("cache-control"),/no-store/);
  const save=()=>visit(path,owner,{plan,revision:"start"});
  plan.prospects.push({id:"one",name:"Example Buyer",company:"Example",followUp:"2027-01-06"});
  plan.sequences.push({id:"intro",name:"Introduction",prospectId:"one",email:"Draft message"});
  assert.equal((await save()).status,200);
  assert.equal((await save()).status,409);
  const html=await (await visit(path)).text();
  assert.match(html,/Example Buyer/);
  assert.match(html,/Draft message/);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await visit("/")).status,403);
  assert.equal((await visit(path)).status,403);
  assert.equal((await save()).status,403);
});

test("shared release retains registered short host and rejects a mismatched label",async t=>{
  t.mock.method(console,"log",()=>{});
  const {run,one}=fleet(t,{short:true});
  assert.equal(one.target.host,"one.learnrudi.com");
  assert.deepEqual((await run()).map(row=>row.status),["published","published","published"]);
  assert.equal(one.candidate.bindings.find(b=>b.name==="HOST").text,one.target.host);
  one.data.resources.companySubdomain="two";
  await assert.rejects(run(false),/Invalid organization subdomain/);
});
