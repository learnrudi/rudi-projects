import test from "node:test";
import assert from "node:assert/strict";
import {fixture,owner,origin} from "../workspace-fixture.mjs";
import {createPlan} from "../../src/plan.mjs";

const route="/workspace/portfolio";
const slug="w-"+"a".repeat(64);
const editor="/workspace/plans/"+slug;
const parse=(html,id)=>JSON.parse(html.split('id="'+id+'">')[1].split("</script>")[0]);

test("LearnRUDI portfolio combines only active owned original and online schedules",async t=>{
  const {send,db,dispose}=await fixture(undefined,{manager:true,shared:"guests"});
  t.after(dispose);
  const seed=async(id,client,name,role="owner",enabled=1,active=1)=>{
    const document=createPlan(name,"2027-01");
    document.objective="Private brief";
    document.tasks=[{id:"a",name:"Meeting",group:"Week 1",kind:"meeting",assignee:"",lead:"Private lead",
      start:"2027-01-05",end:"2027-01-05",notes:"Private notes",status:"Planned",needs:[]}];
    await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'r',?,?)")
      .bind(id,client,JSON.stringify(document),active).run();
    await db.prepare("INSERT INTO members VALUES(?,?,?,?)").bind(id,owner,role,enabled).run();
  };
  await seed("alpha","rudi","First");
  await seed("hidden","rudi","Excluded viewer","viewer");
  await seed("disabled","rudi","Excluded disabled","owner",0);
  await seed("inactive","rudi","Excluded inactive","owner",1,0);
  await seed("client","external","Excluded other tenant");
  await seed("invalid","rudi-online","Excluded malformed");
  assert.equal((await send(route)).status,404);
  await seed(slug,"rudi-online","Second </script><img>");
  const response=await send(route);
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control"),/no-store/);
  assert.match(response.headers.get("content-security-policy"),/script-src 'sha256-/);
  const html=await response.text();
  assert.doesNotMatch(html,/Private (brief|lead|notes)|Excluded|Second <\/script>|id="(?:saveCopy|addTask|projectAccess)"/);
  const {projects,links}=parse(html,"schedule-data");
  assert.equal(links.portfolio,route);
  for(const [site,home] of [["https://workspace.learnrudi.com","/"],["https://rudi.learnrudi.com","/workspace"]]){
    for(const [path,id] of [[route,"schedule-data"],[editor,"portalProjects"]]){
      const result=await send(path,owner,undefined,site,"online",undefined,undefined,site);
      assert.equal(result.status,200);
      const data=parse(await result.text(),id);
      assert.deepEqual(data.links,{...links,home});
      assert.deepEqual(data.projects.map(p=>p.path),[origin+"/projects/alpha",editor]);
    }
  }
  assert.deepEqual(projects.map(p=>p.path),["/projects/alpha",editor]);
  assert.equal(projects[1].name,"Second </script><img>");
  assert.deepEqual(Object.keys(projects[0].rows[0]).sort(),["end","group","kind","name","start","status"]);
  for(const [path,audience] of [[editor,"online"],["/projects/alpha","pilot"]]){
    const result=await send(path,owner,undefined,origin,audience);
    assert.equal(result.status,200);
    const page=await result.text();
    const choices=parse(page,"portalProjects");
    assert.deepEqual(choices.projects,projects.map(({path,slug,name})=>({path,slug,name})));
    assert.doesNotMatch(page,/Excluded/);
  }
  assert.equal((await send(route,owner,{})).status,405);
  assert.equal((await send(route,"")).status,401);
  for(const audience of ["pilot","guests"])
    assert.equal((await send(route,owner,undefined,origin,audience)).status,401);
  const viewer="viewer@example.org";
  await db.prepare("INSERT INTO members VALUES(?,?,'viewer',1)").bind(slug,viewer).run();
  assert.equal((await send(route,viewer)).status,403);
  const restricted=await send(editor,viewer);
  assert.equal(restricted.status,200);
  assert.doesNotMatch(await restricted.text(),/id="portalProjects"|\/projects\/alpha/);
  await db.prepare("UPDATE members SET enabled=0 WHERE project='alpha'").run();
  assert.equal((await send(route)).status,404);
  assert.doesNotMatch(await (await send(editor)).text(),/id="portalProjects"/);
});
