import test from "node:test";
import assert from "node:assert/strict";
import {portalFixture,owner,guest} from "../portal-fixture.mjs";
import {reviewedSnapshot} from "../reviewed-release.mjs";
import {signature} from "../client-access.mjs";
import {portalTabs,viewerAreas} from "../portal-profile.mjs";

const api="/projects/workspace/access/second",direct="/workspace/initiatives/second/";
const home="/workspace/home",preview="/projects/workspace/viewers/";
async function fixture(t,foreign=true){
  const f=await portalFixture();
  t.after(f.dispose);
  const {db,send,slug,origin,viewers}=f;
  for(const key of foreign?["second","excluded","foreign"]:["second","excluded"]){
    await db.prepare(`INSERT INTO projects(slug,client,revision,document,active)
      SELECT ?,?,'r2',json_set(document,'$.name',?,'$.tasks[0].name','Second task',
      '$.team[0].role','Sponsor','$.team[0].email','PRIVATE email'),1 FROM projects WHERE slug=?`)
      .bind(key,key==="foreign"?"elsewhere":f.client,key==="second"?"Second project":"PRIVATE other",slug).run();
    await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(key,owner).run();
  }
  const json=async(path,email=owner,aud="owner")=>{
    const reply=await send(path,email,undefined,aud,origin,"application/json");
    assert.equal(reply.status,200);
    return reply.json();
  };
  const change=async(email=viewers[0],member="Teammate 1")=>{
    const data=await json(api);
    const {id,revision,version}=data.viewers.find(v=>v.email===email);
    const {review,meetings}=data.snapshot;
    const selection=version?null:"1".repeat(review.workspace.team.length+review.rows.length+meetings.length);
    return {selection,action:version?"remove":"grant",id,email,member,revision,version,projectRevision:data.revision};
  };
  return {...f,json,change};
}

test("only an owner can grant and revoke one approved sign-in without changing the primary or sending mail",async t=>{
  const {change,send,read,json,db,viewers}=await fixture(t);
  const before=await read(),[reader,other]=viewers;
  const input=await change();
  assert.equal((await send(api,reader,input,"view")).status,401);
  assert.equal((await send(api,reader,input)).status,403);
  assert.equal((await send(api,owner,input,"owner","https://elsewhere.example.org")).status,403);
  assert.equal((await send("/projects/workspace/access/foreign",owner,input)).status,403);
  for(const patch of [{projectRevision:"stale"},{email:other},{revision:-1},{member:"Missing"}])
    assert.equal((await send(api,owner,{...input,...patch})).status,409);
  for(const patch of [{role:"owner"},{sendInvite:true},{snapshot:{}},{selection:""},{selection:"0".repeat(input.selection.length)}])
    assert.equal((await send(api,owner,{...input,...patch})).status,400);
  assert.equal((await send(api,owner,input)).status,200);
  assert.equal((await send(api,owner,input)).status,409);
  assert.equal((await send(api,owner,await change(other))).status,409);
  assert.deepEqual(await read(),before);
  const dashboard=await json("/projects/workspace/home");
  const first=dashboard.plans.find(p=>p.team[0].visibleTabs?.length===2);
  const second=dashboard.plans.find(p=>p.slug==="second");
  assert.equal(second.team[0].access,"viewer");
  assert.equal(second.team[0].role,"Sponsor");
  assert.ok(first.team[0].identity);
  assert.equal(second.team[0].identity,first.team[0].identity);
  assert.doesNotMatch(JSON.stringify(dashboard),/@example.org/);
  const revoke=await change();
  assert.equal((await send(api,owner,revoke)).status,200);
  assert.equal((await send(direct,reader,undefined,"view")).status,403);
  assert.equal((await json(home,reader,"view")).plans.length,1);
  assert.equal((await send(api,owner,input)).status,200);
  assert.equal((await send(api,owner,revoke)).status,409);
  await db.prepare("DELETE FROM viewer_access WHERE id=?").bind(input.id).run();
  assert.equal((await send(direct,reader,undefined,"view")).status,403);
});

test("a personal portfolio and every deep link honor independent tabs, approvals and active assignments",async t=>{
  const {db,viewers,send,slug,json,change}=await fixture(t);
  const [reader,other]=viewers;
  const input=await change();
  assert.equal((await send(direct,reader,undefined,"view")).status,403);
  assert.equal((await send(api,owner,input)).status,200);
  const read=()=>json(home,reader,"view");
  const dashboard=await read();
  assert.deepEqual(dashboard.plans.map(p=>p.slug),[slug,"second"]);
  assert.ok(dashboard.plans.every(p=>p.role==="viewer"));
  assert.equal(dashboard.portfolio,false);
  assert.equal(dashboard.plans[1].path,direct);
  assert.equal(dashboard.plans[1].tasks[0].name,"Second task");
  assert.doesNotMatch(JSON.stringify(dashboard),/PRIVATE|@example|manageSlug|viewer_id|planRevision|Handout|approved|excluded/);
  const sample=await json(preview+input.id);
  assert.deepEqual(sample.plans.map(p=>p.name),dashboard.plans.map(p=>p.name));
  assert.equal((await send(sample.plans[1].path)).status,200);
  assert.equal((await send(preview+input.id,reader,undefined,"view")).status,401);
  assert.equal((await json(home,other,"view")).plans.length,1);
  assert.equal((await send(direct,other,undefined,"view")).status,403);
  assert.equal((await send(direct,reader,{},"view")).status,405);
  assert.equal((await send(direct,reader,undefined,"guest")).status,401);
  assert.equal((await send("/projects/portfolio/gantt",reader,undefined,"view")).status,401);
  assert.equal((await send(direct.replace("second","excluded"),reader,undefined,"view")).status,403);
  await db.prepare(`UPDATE projects SET document=json_set(document,'$.name','PRIVATE rename',
    '$.tasks[0].name','PRIVATE change','$.team[0].role','PRIVATE new role',
    '$.tasks[#]',json('{"id":"extra","name":"PRIVATE work","kind":"work"}')) WHERE slug='second'`).run();
  const response=await send(direct,reader,undefined,"view");
  assert.equal(response.status,200);
  const html=await response.text();
  assert.doesNotMatch(html,/PRIVATE|Handout 0|@example.org|Guide0/);
  assert.match(html,/Second task/);
  await db.prepare("UPDATE viewer_access SET tabs='[]' WHERE id=?").bind(input.id).run();
  assert.deepEqual((await read()).plans.map(p=>p.slug),["second"]);
  assert.equal((await send("/shared/",reader,undefined,"guest")).status,302);
  for(const sql of ["UPDATE projects SET active=0","UPDATE projects SET client='other'","UPDATE projects SET document=json_set(document,'$.team',json('[]'))"]){
    await db.prepare(sql+" WHERE slug='second'").run();
    assert.equal((await send(direct,reader,undefined,"view")).status,403);
    assert.equal((await send(home,reader,undefined,"view")).status,403);
    await db.prepare("UPDATE projects SET active=1,client=? WHERE slug='second'").bind((await db.prepare("SELECT client FROM projects WHERE slug=?").bind(slug).first()).client).run();
  }
});

test("guest portfolio uses only guest routes and reviewed release inventory tracks the extra grant",async t=>{
  const {grant,send,change,json,db,slug,client,viewers}=await fixture(t,false);
  assert.equal((await grant({sendInvite:false})).status,200);
  const inspect=()=>reviewedSnapshot(async sql=>(await db.prepare(sql).all()).results,
    {target:{slug,client},receipt:{privateProjects:["second","excluded"],viewerRoster:signature([...viewers].sort())},
      config:{bindings:[{name:"PORTAL_GUEST_AUD",type:"plain_text",text:"guest"}]},defaults:portalTabs},owner);
  const before=await inspect();
  const input=await change(guest,"Teammate 3");
  input.selection="001"+"0".repeat(input.selection.length-3);
  assert.equal((await send(api,owner,input)).status,200);
  assert.notEqual((await inspect()).hash,before.hash);
  const data=await json("/shared/",guest,"guest");
  assert.equal(data.plans.length,2);
  assert.equal(data.plans[0].scheduleVisible,false);
  assert.equal(data.plans[1].path,"/shared/initiatives/second/");
  assert.deepEqual(data.plans[1].team.map(p=>p.name),["Teammate 3"]);
  assert.deepEqual(data.plans[1].tasks,[]);
  const page=await (await send(data.plans[1].path,guest,undefined,"guest")).text();
  assert.doesNotMatch(page,/Teammate 1|Second task|PRIVATE/);
  assert.equal((await send(data.plans[1].path,guest,undefined,"guest")).status,200);
  assert.equal((await send(direct,guest,undefined,"view")).status,403);
  assert.equal((await send(home,guest,undefined,"view")).status,403);
  assert.equal((await send(data.plans[1].path,viewers[0],undefined,"guest")).status,403);
});

test("each additional tab is independent, survives preview and preserves the reviewed fields",async t=>{
  const {send,change,json,viewers,db,slug}=await fixture(t);
  const [reader]=viewers;
  const original=await change();
  assert.equal((await send(api,owner,original)).status,200);
  const snapshot=async()=>JSON.parse((await db.prepare("SELECT snapshot FROM portal_initiative_access").first()).snapshot);
  const initial=await snapshot();
  const options=async tabs=>({...await change(),action:"update",tabs,files:[]});
  const request=await options(portalTabs);
  for(const patch of [{tabs:["unknown"]},{files:["unknown"]},{tabs:["tasks","tasks"]},
    {tabs:[],files:["doc0"]},{sendInvite:true},{selection:null,role:"owner"}])
    assert.equal((await send(api,owner,{...request,...patch})).status,400);
  assert.equal((await send(api,reader,request,"view")).status,401);
  assert.equal((await send(api,owner,{...request,projectRevision:"old"})).status,409);
  await db.prepare("UPDATE projects SET document=json_set(document,'$.tasks[0].name','PRIVATE renamed') WHERE slug='second'").run();
  for(let mask=0;mask<2**viewerAreas.length;mask++){
    const tabs=viewerAreas.filter((key,i)=>mask&(1<<i));
    assert.equal((await send(api,owner,await options(tabs))).status,200);
    const saved=(await json(api)).viewers.find(v=>v.id===request.id);
    assert.deepEqual(saved.tabs,tabs);
    const data=await json(home,reader,"view");
    assert.equal(data.plans[0].slug,slug);
    const response=await send(direct,reader,undefined,"view");
    assert.equal(response.status,mask?200:403);
    const html=await response.text();
    if(!mask){
      assert.equal(data.plans.length,1);
      assert(!data.plans[0].library);
      continue;
    }
    const p=data.plans[1];
    assert.equal(p.teamVisible,tabs.includes("team"));
    assert.equal(p.scheduleVisible,tabs.some(key=>["gantt","tasks","board","calendar"].includes(key)));
    assert.equal(!!p.tasks[0]?.start,tabs.includes("gantt"));
    assert.equal(!!p.library,tabs.includes("library"));
    assert.doesNotMatch(JSON.stringify(data),/PRIVATE|Handout|@example|digest/);
    assert.deepEqual((await json(preview+request.id)).plans[1].tasks,p.tasks);
    const page=JSON.parse(html.split('id="schedule-data">')[1].split("</script>")[0]);
    assert.deepEqual([...portalTabs.filter(k=>page.tabs[k]==="view"),...page.layouts],tabs);
    assert.equal(page.rows.length,p.tasks.length);
    assert.equal(page.workspace.team.length,p.team.length);
  }
  assert.equal((await send(api,owner,request)).status,409);
  const after=await snapshot();
  assert.deepEqual(after,{...initial,files:[],review:{...initial.review,tabs:{...initial.review.tabs,library:"view",board:"view",calendar:"view"}}});
});

test("only explicitly approved current PDFs open on each audience's route, even from a saved link",async t=>{
  const {send,change,json,grant,viewers,db,files,origin,slug}=await fixture(t);
  const [reader,other]=viewers;
  const doc=JSON.parse((await db.prepare("SELECT document FROM projects WHERE slug='second'").first()).document).library.items[0];
  const key="/files/"+doc.digest;
  await files.put("projects/second"+key,await (await files.get("projects/"+slug+key)).arrayBuffer());
  const input={...await change(),tabs:["library"],files:[doc.id]};
  assert.equal((await send(api,owner,input)).status,200);
  const path=direct+"library/"+doc.id+".pdf";
  const sample=preview+input.id+"/second/library/"+doc.id+".pdf";
  const dashboard=await json(home,reader,"view");
  assert.deepEqual(dashboard.plans[1].library,[{title:doc.title,url:origin+path}]);
  assert.doesNotMatch(JSON.stringify(dashboard),/Guide0|digest|Handout 1|Second task|PRIVATE/);
  assert.equal((await json(preview+input.id)).plans[1].library[0].url,origin+sample);
  assert.equal((await send(sample)).status,200);
  assert.equal((await send(sample,reader,undefined,"view")).status,401);
  const open=p=>send(p,reader,undefined,"view");
  assert.equal((await open("/projects/workspace/library")).status,401);
  const pdf=await open(path);
  assert.equal(pdf.status,200);
  assert.match(pdf.headers.get("cache-control"),/no-store/);
  assert.match(await pdf.text(),/^%PDF/);
  assert.equal((await open(path.replace("doc0","doc1"))).status,403);
  assert.equal((await send(path,other,undefined,"view")).status,403);
  assert.equal((await send(path,reader,{},"view")).status,405);
  assert.equal((await grant({sendInvite:false,tabs:portalTabs})).status,200);
  const extra={...await change(guest,"Teammate 3"),tabs:portalTabs,files:[doc.id]};
  assert.equal((await send(api,owner,extra)).status,200);
  const guestPath="/shared/initiatives/second/library/doc0.pdf";
  const shared=await json("/shared/",guest,"guest");
  assert(shared.plans.every(p=>p.library.every(d=>d.url.startsWith(origin+"/shared/"))));
  assert.equal((await send(guestPath,guest,undefined,"guest")).status,200);
  assert.equal((await send(guestPath,reader,undefined,"guest")).status,403);
  assert.equal((await send(api,owner,{...await change(),action:"update",tabs:["tasks"],files:[]})).status,200);
  assert.equal((await open(path)).status,403);
  assert.equal((await send(sample)).status,403);
  await db.prepare("UPDATE projects SET document=json_set(document,'$.library.items[0].digest',?) WHERE slug='second'")
    .bind("0".repeat(64)).run();
  assert.equal((await send(guestPath,guest,undefined,"guest")).status,403);
  assert.deepEqual((await json("/shared/",guest,"guest")).plans[1].library,[]);
});

test("profile links are scoped to the approved Team and follow the sign-in across display names",async t=>{
  const {db,send,json,viewers,change,slug}=await fixture(t);
  const reader=viewers[0];
  await db.prepare("UPDATE projects SET document=json_set(document,'$.team[0].name','Alternate name','$.team[0].teamGroup','PRIVATE group') WHERE slug='second'").run();
  await db.prepare("INSERT INTO project_signin_links VALUES('second',?,'Teammate 2','owner-second')").bind(owner).run();
  const input=await change(reader,"Alternate name");
  assert.equal((await send(api,owner,input)).status,200);
  const results=await json(home,reader,"view");
  const [p,q]=results.plans;
  assert.equal(p.slug,slug);
  assert.equal(q.team[0].name,"Alternate name");
  assert.ok(p.team[0].teamProfile);
  assert.equal(p.team[0].teamProfile,q.team[0].teamProfile);
  assert.notEqual(p.team[0].role,q.team[0].role);
  assert(!p.team[1].teamProfile&&!q.team[1].teamProfile);
  assert.ok(p.team[2].teamProfile&&p.team[2].teamProfile===q.team[2].teamProfile);
  assert.doesNotMatch(JSON.stringify(results),/@example|PRIVATE|owner-second|verifiedLinks|visibleTabs|viewer_id/);
  const sample=await json(preview+input.id);
  assert.deepEqual(sample.plans.map(p=>p.team),results.plans.map(p=>p.team));
  await db.prepare("UPDATE viewer_access SET tabs='[\"tasks\"]' WHERE id=?").bind(input.id).run();
  const hidden=await json(home,reader,"view");
  assert.deepEqual(hidden.plans[0].team,[]);
  assert.doesNotMatch(JSON.stringify(hidden),/teamProfile|@example|PRIVATE/);
});

test("one manager has two independent assignments and only the assigned initiative can change",async t=>{
  const {change,send,read,access,view,editor,viewers,db,json}=await fixture(t,false);
  const [manager,reader]=viewers;
  const policy={role:"manager",first:"board"};
  const tabs=["team","tasks","board","calendar","gantt","overview"];
  const {viewers:rows,projectRevision}=await read();
  const row=rows.find(person=>person.email===viewers[0]);
  const promote={...row,projectRevision,tabs,policy};
  assert.equal((await send(access,owner,promote)).status,200);
  const extra={...await change(),policy:{...policy,first:"calendar"},tabs,files:[]};
  assert.equal((await send(api,owner,extra)).status,200);
  const dashboard=await json(home,manager,"view");
  assert.deepEqual(dashboard.plans.map(p=>[p.role,p.first]),[["manager","board"],["manager","calendar"]]);
  const visit=(path,body)=>send(path,manager,body,"view");
  assert.equal((await visit("/workspace/initiatives/excluded/")).status,403);
  assert.equal((await visit(editor)).status,401);
  assert.equal((await visit("/projects/workspace/profile")).status,401);
  for(const path of [view,direct]){
    const page=await (await visit(path)).text();
    assert.match(page,/data-project-role="manager"/);
    assert.doesNotMatch(page,/data-manager-id="\d+"|data-activity="enabled"/);
    const {plan,edition:revision}=JSON.parse(page.split('id="baseline">')[1].split("</script>")[0]);
    assert.equal(plan.library,undefined);
    const save=plan=>visit(path,{plan,revision});
    assert.equal((await save({...plan,objective:"Manager brief"})).status,200);
    assert.equal((await save(plan)).status,409);
    const roster=await json(path+"permissions",manager,"view");
    assert(!roster.viewers.some(v=>v.email===manager));
    if(path===view){
      const target=roster.viewers.find(v=>v.email===reader);
      const {id,email,revision,member,linkId}=target;
      const set=role=>visit(path+"permissions",{id,email,revision,member,linkId,projectRevision:roster.projectRevision,
        tabs:["gantt"],policy:{role,first:"gantt"}});
      assert.equal((await set("manager")).status,403);
      assert.equal((await set("viewer")).status,200);
      const html=await (await send(view,reader,undefined,"view")).text();
      assert.doesNotMatch(html,/PRIVATE notes|Manager brief/);
    }
  }
  const previewPage=await (await send(editor+"/preview/1")).text();
  assert.match(previewPage,/data-project-role="viewer".*data-preview-role="manager"/);
  assert.equal((await send(api,owner,await change())).status,200);
  assert.equal((await visit(direct)).status,403);
  assert.equal((await visit(direct+"permissions")).status,403);
  assert.equal((await visit(view)).status,200);
  await db.prepare("UPDATE viewer_access SET tabs='[]' WHERE email=?").bind(manager).run();
  assert.equal((await visit(view)).status,403);
});

test("a contributor changes reviewed dates and status without receiving private fields or changing unrelated work",async t=>{
  const {read,send,access,view,viewers,db}=await fixture(t,false);
  const {viewers:rows,projectRevision}=await read();
  const row=rows.find(person=>person.email===viewers[0]);
  const tabs=["board","calendar"];
  const policy={role:"contributor",first:"board"};
  assert.equal((await send(access,owner,{...row,tabs,projectRevision,policy})).status,200);
  const readPage=()=>send(view,viewers[0],undefined,"view").then(r=>r.text());
  const html=await readPage();
  assert.doesNotMatch(html,/PRIVATE notes|PRIVATE lead|PRIVATE other/);
  const edit=patch=>send(view,viewers[0],{revision:projectRevision,id:"item",status:"In progress",
    start:"2026-12-03",end:"2026-12-10",...patch},"view");
  for(const patch of [{id:"unknown"},{notes:"private"},{status:"invalid"},{end:"2026-12-01"}])
    assert.equal((await edit(patch)).ok,false);
  assert.equal((await edit({})).status,200);
  assert.equal((await edit({})).status,409);
  const saved=await db.prepare("SELECT document FROM projects WHERE revision<>? AND slug NOT IN ('second','excluded')").bind(projectRevision).first();
  const [task]=JSON.parse(saved.document).tasks;
  assert.equal(task.start,"2026-12-03");
  assert.equal(task.notes,"PRIVATE notes");
  assert.doesNotMatch(await readPage(),/PRIVATE notes/);
});

test("original and guest routes omit private planning details and retired rows on both projects",async t=>{
  const {db,grant,send,view,shared,viewers,json,change}=await fixture(t,false);
  assert.equal((await grant({sendInvite:false,tabs:["team","gantt"]})).status,200);
  for(const input of [await change(),await change(guest,"Teammate 3")])
    assert.equal((await send(api,owner,input)).status,200);
  const history={by:"PRIVATE reviewer",at:"2026-12-30T12:00:00.000Z",reason:"PRIVATE change"};
  await db.prepare("UPDATE projects SET document=json_set(document,'$.tasks[0].priority','Urgent','$.tasks[0].retirementHistory',json(?))")
    .bind(JSON.stringify([history])).run();
  const verify=async count=>{
    for(const [email,audience,root,primary,secondary] of [
      [viewers[0],"view",home,view,direct],[guest,"guest","/shared/",shared,"/shared/initiatives/second/"]]){
      const dashboard=await json(root,email,audience);
      assert.equal(dashboard.plans.length,2);
      for(const plan of dashboard.plans)assert.equal(plan.tasks.length,count);
      const data=[dashboard];
      for(const path of [primary,secondary]){
        const page=await send(path,email,undefined,audience);
        assert.equal(page.status,200);
        const html=await page.text();
        assert.doesNotMatch(html,/PRIVATE (reviewer|change|notes|lead)/);
        const review=JSON.parse(html.split('id="schedule-data">')[1].split("</script>")[0]);
        assert.equal(review.rows.length,count);
        data.push(review);
      }
      assert.doesNotMatch(JSON.stringify(data),/PRIVATE|Urgent|retired|retirementHistory|priority|@example/);
      if(!count)assert.doesNotMatch(JSON.stringify(data),/Site visit|Second task/);
    }
  };
  await verify(1);
  await db.prepare("UPDATE projects SET document=json_set(document,'$.tasks[0].retired',json(?))")
    .bind(JSON.stringify(history)).run();
  await verify(0);
});
