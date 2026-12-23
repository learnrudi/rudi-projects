import test from "node:test";
import assert from "node:assert/strict";
import {checkPortfolio} from "../portfolio-release.mjs";
import {portalFixture,owner,guest} from "../portal-fixture.mjs";

test("portfolio releases require the registered host, exact projects and a settled journal",()=>{
  const target={host:"studio.learnrudi.com",client:"studio",slug:"launch"};
  const input={...target,privateProjects:["training"]};
  const resources={privateProjects:["training"],portalRelease:{}};
  const check=(change={},patch={})=>checkPortfolio({...input,...change},["studio"],{portal:{target},resources:{...resources,...patch}});
  assert.equal(check(),target);
  for(const change of [{host:"other.learnrudi.com"},{client:"rudi"},{slug:"other"},{privateProjects:[]}])
    assert.throws(()=>check(change));
  assert.throws(()=>check({},{pendingProject:{}}));
  assert.throws(()=>check({},{portalRelease:{guests:"changed"}}));
});

const path="/projects/portfolio/gantt";
async function seed({db,client},slug,other={}){
  const {enabled=1,active=1,tenant=client}=other;
  const plan={name:"Project "+slug,sections:["Design"],tasks:[{kind:"decision",name:"Review </script><img>",
    group:"Design",start:"2027-01-01",end:"2027-01-01",status:"Planned",notes:"SECRET"}]};
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'v2',?,?)")
    .bind(slug,tenant,JSON.stringify(plan),active).run();
  await db.prepare("INSERT INTO members VALUES(?,?,'owner',?)").bind(slug,owner,enabled).run();
}

test("portfolio includes only the active owner's schedules in this tenant",async t=>{
  const site=await portalFixture({mail:false});
  t.after(site.dispose);
  const {send,viewers,editor,view,db}=site;
  assert.equal((await send(path)).status,403);
  await seed(site,"private");
  await seed(site,"other",{tenant:"other"});
  await seed(site,"off",{enabled:0});
  await seed(site,"inactive",{active:0});
  for(const [user,aud,status] of [[viewers[1],"view",401],[guest,"guest",401],[viewers[0],"owner",403]]){
    const response=await send(path,user,undefined,aud);
    assert.equal(response.status,status);
    assert.equal(await response.text(),"");
  }
  assert.equal((await send(path,owner,{})).status,405);
  assert.equal((await send(path+"?p=private")).status,404);
  assert.equal((await send("/shared/portfolio/gantt")).status,404);
  const open=await send(path);
  assert.equal(open.status,200);
  assert.match(open.headers.get("cache-control"),/no-store/);
  assert.match(open.headers.get("content-security-policy"),/script-src 'sha256-/);
  const html=await open.text();
  assert.doesNotMatch(html,/SECRET|PRIVATE notes|PRIVATE lead|Handout 0|Teammate 1|<\/script><img>|@example.org/);
  const parse=body=>JSON.parse(body.split('id="schedule-data">')[1].split("</script>")[0]);
  const {projects}=parse(html);
  assert.deepEqual(projects.map(p=>p.slug),[site.slug,"private"]);
  assert.equal(projects[1].rows[0].name,"Review </script><img>");
  assert.deepEqual(Object.keys(projects[1].rows[0]).sort(),["end","group","kind","name","start","status"]);
  assert.match(html,/const editing=false;/);
  assert.doesNotMatch(html,/id="(?:addTask|saveCopy|accessSettings|portalProjects)"/);
  assert.doesNotMatch(await (await send(view,viewers[0],undefined,"view")).text(),/Project private|Portfolio Gantt/);
  assert.doesNotMatch(await (await send(editor+"/preview")).text(),/Project private|Portfolio Gantt/);
  await db.prepare("UPDATE projects SET document=json_set(document,'$.tasks[0].end','2027-01-02') WHERE slug=?").bind(site.slug).run();
  assert.equal(parse(await (await send(path)).text()).projects[0].rows[0].end,"2027-01-02");
  await db.prepare("UPDATE members SET enabled=0 WHERE project='private'").run();
  assert.equal((await send(path)).status,403);
});
