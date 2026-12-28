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
    assert.match(await response.text(),/^(?:No access to this content\. Contact the project owner\.)?$/);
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
