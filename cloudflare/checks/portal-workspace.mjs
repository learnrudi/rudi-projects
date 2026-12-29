import assert from "node:assert/strict";
import test from "node:test";
import {portalFixture,guest,owner} from "../portal-fixture.mjs";
import {portalTabs} from "../portal-profile.mjs";

const home="/projects/workspace/home";
async function page(response){
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control"),/no-store/);
  assert.match(response.headers.get("content-security-policy"),/script-src 'sha256-/);
  const html=await response.text();
  assert.doesNotMatch(html,/PRIVATE|@example.org|Handout 0|Guide0|Casey Taylor|"linkVersion"\s*:/);
  return JSON.parse(html.split('id="workspaceData">')[1].split("</script>")[0]);
}

test("the short entry routes by verified address without exchanging audience or expanding access",async t=>{
  const alternate="viewer2@example.org";
  const f=await portalFixture({alternate});
  t.after(f.dispose);
  const {db,slug,viewers,send,grant,origin,shared}=f;
  const entry=(email,aud="guest")=>send("/shared/",email,undefined,aud);
  const dashboard=async (path,email,aud)=>page(await send(path,email,undefined,aud));
  const route=async (email,next)=>{
    const response=await entry(email);
    assert.equal(response.status,302);
    assert.equal(response.headers.get("location"),next);
    assert.match(response.headers.get("cache-control"),/no-store/);
    assert.equal(await response.text(),"");
    assert.equal((await send(next,email,undefined,"guest")).status,401);
  };
  for(const email of [owner,alternate]){
    await route(email,"/projects/");
    assert.deepEqual(await dashboard("/projects/",email,"owner"),await dashboard(home,owner,"owner"));
    assert.equal((await entry(email,"owner")).status,401);
    assert.equal((await entry(email,"view")).status,401);
  }
  const reader=viewers[0];
  await route(reader,"/workspace/home");
  const review=await dashboard("/workspace/home",reader,"view");
  assert.deepEqual(review,await dashboard("/",reader,"view"));
  assert.deepEqual(review,await dashboard("/workspace/",reader,"view"));
  assert.equal((await dashboard("/workspace/home",alternate,"view")).plans[0].role,"viewer");
  assert.equal((await send("/projects/",reader,undefined,"owner")).status,403);
  assert.equal((await entry(guest)).status,403);
  assert.equal((await grant({tabs:portalTabs,sendInvite:false})).status,200);
  assert.deepEqual(await page(await entry(guest)),await dashboard(shared+"workspace",guest,"guest"));
  assert.equal((await send("/workspace/home",guest,undefined,"view")).status,403);
  assert.equal((await send("/projects/",guest,undefined,"owner")).status,403);
  for(const path of ["/","/shared/","/projects/","/workspace/home"]){
    assert.equal((await send(path,guest,{action:"save"},"guest")).status,405);
    assert.equal((await send(path+"?next=/projects/",guest,undefined,"guest")).status,404);
  }
  const refresh=()=>send("/shared/",guest,undefined,"guest",origin,"application/json");
  await db.prepare("UPDATE viewer_access SET tabs=? WHERE email=?").bind('["team"]',guest).run();
  const filtered=await (await refresh()).json();
  assert.equal(filtered.plans[0].scheduleVisible,false);
  assert.equal(filtered.plans[0].teamVisible,true);
  assert.equal(filtered.portfolio,false);
  await db.prepare("UPDATE viewer_access SET tabs='[]' WHERE email IN (?,?)").bind(guest,reader).run();
  for(const user of [guest,reader,"unknown@example.org"])assert.equal((await entry(user)).status,403);
  assert.equal((await refresh()).status,403);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(slug).run();
  assert.equal((await send("/projects/",alternate)).status,403);
});

test("workspace home and updates enforce tenant, owner, membership and audience",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const {db,slug,client,viewers,send,view,shared,origin}=f;
  for(const [key,tenant,active,enabled] of [["allowed",client,1,1],["disabled",client,1,0],
    ["inactive",client,0,1],["foreign","another",1,1]]){
    await db.prepare(`INSERT INTO projects(slug,client,revision,document,active)
      SELECT ?,?,'rev',json_set(document,'$.name',?),? FROM projects WHERE slug=?`).bind(key,tenant,key,active,slug).run();
    await db.prepare("INSERT INTO members VALUES(?,?,'owner',?)").bind(key,owner,enabled).run();
  }
  const dashboard=await page(await send(home));
  assert.deepEqual(dashboard.plans.map(p=>p.slug).sort(),["allowed",slug].sort());
  assert.deepEqual(await page(await send("/projects/")),dashboard);
  assert.equal(dashboard.portfolio,"/projects/portfolio/gantt");
  assert.equal(dashboard.creator,false);
  assert.ok(dashboard.plans.every(p=>p.path==="/projects/"+p.slug&&p.role==="owner"));
  const update=()=>send(home,owner,undefined,"owner",origin,"application/json");
  assert.deepEqual(await (await update()).json(),dashboard);
  for(const [path,user,aud,status] of [[home,viewers[1],"view",401],[home,viewers[1],"owner",403],
    [view+"workspace",owner,"owner",401],[view+"workspace",guest,"view",403],
    [shared+"workspace",viewers[0],"guest",403],[shared+"workspace",viewers[0],"view",401],
    [view+"workspace?owner=true",viewers[0],"view",404]]){
    const response=await send(path,user,undefined,aud,origin,"application/json");
    assert.equal(response.status,status);
    assert.match(await response.text(),/^(?:No access to this content\. Contact the initiative owner\.)?$/);
  }
  const single=await db.prepare("UPDATE members SET enabled=0 WHERE project='allowed'").run();
  assert.equal(single.meta.changes,1);
  assert.equal((await (await update()).json()).portfolio,false);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(slug).run();
  assert.equal((await update()).status,403);
  assert.equal((await send(home)).status,403);
});

test("all 32 reviewed tab sets restrict workspace markup, task dates and totals, links and refreshes",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const {db,send,view,slug,viewers,origin}=f;
  const path=view+"workspace",user=viewers[0];
  const open=accept=>send(path,user,undefined,"view",origin,accept);
  assert.equal((await send(path,user,{},"view")).status,405);
  const set=tabs=>db.prepare("UPDATE viewer_access SET tabs=? WHERE email=? AND project=?")
    .bind(JSON.stringify(tabs),user,slug).run();
  for(let mask=0;mask<32;mask++){
    const tabs=portalTabs.filter((_,i)=>mask&(1<<i));
    await set(tabs);
    const response=await open();
    if(!tabs.length){
      assert.equal(response.status,403);
      continue;
    }
    const data=await page(response);
    assert.deepEqual(data,await (await open("application/json")).json());
    assert.equal(data.creator,false);
    assert.equal(data.portfolio,false);
    assert.equal(data.plans.length,1);
    const [p]=data.plans;
    assert.equal(p.role,"viewer");
    assert.equal(p.path,view);
    const encoded=JSON.stringify(data);
    assert.doesNotMatch(encoded,/planRevision|linkId|\/projects\/|notes|assignee|documents|objective|permissions/);
    assert.equal(p.teamVisible,tabs.includes("team"));
    if(!p.teamVisible)assert.doesNotMatch(encoded,/Teammate|Partner|"me"/);
    else assert.equal(p.me,"Teammate 1");
    assert.equal(p.scheduleVisible,tabs.includes("gantt")||tabs.includes("tasks"));
    if(!p.scheduleVisible)assert.doesNotMatch(encoded,/2026-12|Site visit|"item"|total|blocked|finish|edited_at|scheduleTab/);
    else{
      assert.equal(p.total,1);
      assert.equal(p.tasks[0].name,"Site visit");
      assert.equal(p.scheduleTab,tabs.includes("gantt")?"gantt":"tasks");
    }
  }
  await set([]);
  assert.equal((await open("application/json")).status,403);
});

test("approved guest dashboard stays on shared routes and revocation removes all access",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const {db,shared,view,send,open,grant,editor}=f;
  assert.equal((await grant({sendInvite:false})).status,200);
  const [p]=(await page(await open(shared+"workspace"))).plans;
  assert.equal(p.path,shared);
  assert.equal(p.team.length,10);
  assert.deepEqual(p.tasks,[]);
  assert.equal((await send(view+"workspace",guest,undefined,"view")).status,403);
  assert.equal((await open(home)).status,401);
  assert.doesNotMatch(await (await send(editor+"/preview")).text(),/href="[^"]*workspace#portfolio"/);
  await db.prepare("UPDATE viewer_access SET tabs='[]' WHERE email=?").bind(guest).run();
  assert.equal((await open(shared+"workspace")).status,403);
});

test("Organization entry stays on the reviewed viewer audience and preserves bookmarks",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const user=f.viewers[0];
  const dashboard=await page(await f.send(f.view+"workspace",user,undefined,"view"));
  for(const route of ["/workspace","/workspace/"]){
    assert.deepEqual(await page(await f.send(route,user,undefined,"view")),dashboard);
    assert.equal((await f.send(route,owner)).status,401);
    assert.equal((await f.open(route)).status,401);
    assert.equal((await f.send(route,user,{},"view")).status,405);
  }
});

test("single-project links, access labels and filtered dashboards preserve separate audiences",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const {db,slug,viewers,grant,origin,send,view,shared,editor}=f;
  assert.equal((await grant({sendInvite:false,tabs:portalTabs})).status,200);
  const load=async()=>await (await send(home,owner,undefined,"owner",origin,"application/json")).json();
  const before=await load();
  assert.equal(before.plans[0].team.at(-1).access,"viewer");
  assert.deepEqual(before.plans[0].team.at(-1).visibleTabs,portalTabs);
  assert.deepEqual(before.plans[0].team[0].visibleTabs,["team","gantt"]);
  assert.deepEqual(before.plans[0].team[2].visibleTabs,portalTabs);
  assert.doesNotMatch(JSON.stringify(before),/@example|viewer_id|approved_by/);
  await db.prepare("UPDATE viewer_access SET tabs='[]' WHERE project=? AND email=?").bind(slug,guest).run();
  assert.deepEqual((await load()).plans[0].team.at(-1).visibleTabs,[]);
  await db.prepare("UPDATE viewer_access SET tabs='[\"overview\"]' WHERE project=? AND email=?").bind(slug,guest).run();
  for(const [user,path,aud] of [[viewers[0],view,"view"],[guest,shared,"guest"]]){
    const html=await (await send(path,user,undefined,aud)).text();
    assert.match(html,/class="workspaceHome"/);
    assert.doesNotMatch(html,/class="portfolioLink"|workspace\/?#portfolio|Casey Taylor|@example/);
    const snapshot=await (await send(path+"workspace",user,undefined,aud,origin,"application/json")).json();
    assert.equal(snapshot.plans.length,1);
    assert.equal(snapshot.portfolio,false);
    assert.doesNotMatch(JSON.stringify(snapshot),/visibleTabs|"access"|displayGroup|@example|manageSlug/);
    for(const route of [home,editor+"/permissions","/projects/portfolio/gantt"])
      assert.equal((await send(route,user,undefined,aud)).status,401);
  }
});

test("Owner cards require active membership and do not leak to the reviewed dashboard",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const path="/projects/workspace/profile";
  const card={action:"saveProfile",name:"Test Owner",title:"Director",photo:"",version:0};
  const read=async()=>await (await f.send(path)).json();
  assert.equal((await read()).email,owner);
  assert.equal((await f.send(path,f.viewers[0],undefined,"view")).status,401);
  assert.equal((await f.send(path,f.viewers[0],card,"owner")).status,403);
  assert.equal((await f.send(path,owner,card,"owner","https://other.example.org")).status,403);
  assert.equal((await f.send(path,owner,card)).status,200);
  assert.equal((await f.send(path,owner,card)).status,409);
  assert.equal((await read()).name,card.name);
  assert.doesNotMatch(await (await f.send("/workspace/",f.viewers[0],undefined,"view")).text(),/Test Owner|owner@example.org/);
  await f.db.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(f.slug).run();
  assert.equal((await f.send(path)).status,403);
  assert.equal((await f.send(path,owner,{...card,version:1})).status,403);
});

test("Only the verified identity groups the owner's assignments across permitted plans",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const {db,slug,client}=f;
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) SELECT 'second',?,'rev',document,1 FROM projects WHERE slug=?")
    .bind(client,slug).run();
  await db.prepare("INSERT INTO members VALUES('second',?,'owner',1)").bind(owner).run();
  await db.prepare("DELETE FROM project_signin_links WHERE member='Teammate 2'").run();
  for(const id of [slug,"second"])await db.prepare("INSERT INTO project_signin_links VALUES(?,?,?,?)")
    .bind(id,owner,"Teammate 2","verified-"+id).run();
  const data=await (await f.send(home,owner,undefined,"owner",f.origin,"application/json")).json();
  assert(!JSON.stringify(data).includes(owner));
  assert.equal(data.manageSlug,slug);
  const [a,b]=data.plans;
  assert.equal(a.team[1].access,"owner");
  assert.equal(b.team[1].access,"owner");
  const other=data.plans.find(p=>p.slug==="second");
  assert.ok(other.team.filter(m=>m.name!=="Teammate 2").every(m=>m.access==="unlinked"&&!m.visibleTabs));
  assert.ok(a.team[1].identity);
  assert.equal(a.team[1].identity,b.team[1].identity);
  assert(!a.team[2].identity&&!b.team[2].identity);
});

test("Owner links require the active organization, current plan and exact saved link",async t=>{
  const f=await portalFixture();
  t.after(f.dispose);
  const {db,slug,send,viewers}=f;
  const api="/projects/workspace/profile";
  const link={action:"linkSelf",slug,planRevision:"v1",member:"Teammate 10"};
  const submit=fields=>send(api,owner,{...link,...fields});
  assert.equal((await send(api,viewers[0],link,"view")).status,401);
  assert.equal((await submit({email:owner})).status,400);
  assert.equal((await submit({})).status,409);
  await db.prepare("DELETE FROM project_signin_links WHERE member='Teammate 10'").run();
  assert.equal((await submit({planRevision:"stale"})).status,409);
  assert.equal((await submit({slug:"another"})).status,409);
  assert.equal((await submit({})).status,200);
  const {plans:[plan]}=await (await send(home,owner,undefined,"owner",f.origin,"application/json")).json();
  assert.equal(plan.me,link.member);
  assert.equal((await submit({action:"unlinkSelf",linkVersion:"stale"})).status,409);
  assert.equal((await submit({action:"unlinkSelf",linkVersion:plan.linkVersion})).status,200);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await submit({})).status,409);
});
