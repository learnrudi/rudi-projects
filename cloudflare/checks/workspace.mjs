import test from "node:test";
import assert from "node:assert/strict";
import {examplePlans} from "../../scripts/examples.mjs";
import {builtInTabs,createPlan,withCapabilities} from "../../src/plan.mjs";
import {fixture,owner,origin,listed} from "../workspace-fixture.mjs";

const viewer="viewer@example.org",editor="editor@example.org";
const api="/workspace/api";
const page=slug=>"/workspace/plans/"+slug;
const snapshot=async response=>{
  assert.equal(response.status,200);
  return JSON.parse((await response.text()).split('id="baseline">')[1].split("</script>")[0]);
};
test("workspace recognizes only the Cloudflare membership return and still checks Access",async t=>{
  const {send,dispose}=await fixture();
  t.after(dispose);
  const marker="?__cf_access_message=membership_restricted";
  const back="/workspace"+marker;
  for(const path of ["/workspace",back]){
    const page=await send(path);
    assert.equal(page.status,200);
    assert.match(await page.text(),/id="accountMenu"/);
    for(const denied of [await send(path,""),await send(path,owner,undefined,origin,"pilot")]){
      assert.equal(denied.status,401);
      assert.match(denied.headers.get("content-type"),/^text\/html/);
      assert.match(denied.headers.get("cache-control"),/no-store/);
      const html=await denied.text();
      assert.match(html,/Send login code/);
      assert.match(html,/href="\/workspace"/);
      assert.doesNotMatch(html,/<script|accountMenu|@example\.org/);
    }
  }
  for(const path of [back+"&next=elsewhere",back+"&"+marker.slice(1),"/workspace?other=1",
    "/workspace?__cf_access_message=other","/workspace/save"+marker,"/workspace/plans/w-"+"0".repeat(64)+marker,
    "/projects/building-rudi-projects"+marker]){
    assert.equal((await send(path)).status,404,path);
  }
  assert.equal((await send(back,owner,{action:"list"})).status,404);
  assert.equal((await send("/workspace/api"+marker,owner,{action:"list"})).status,404);
});

test("online copies preserve every plan and file, reject wrong audiences and protect the private pilot",async t=>{
  const {send,db,bucket,dispose}=await fixture();
  t.after(dispose);
  assert.equal((await send("/workspace","")).status,401);
  assert.equal((await send("/workspace",owner,undefined,origin,"pilot")).status,401);
  assert.equal((await send("/projects/building-rudi-projects")).status,401);
  for(const from of ["null","","https://example.org"]){
    assert.equal((await send(api,owner,{action:"list"},from)).status,403);
  }
  assert.equal((await send(api,owner,{action:"save",plan:{}})).status,422);
  for(const plan of examplePlans()){
    const body={action:"save",plan};
    assert.equal((await send(api,viewer,body)).status,403);
    const created=await send(api,owner,body);
    assert.equal(created.status,200);
    const {slug}=await created.json();
    assert.equal((await (await send(api,owner,body)).json()).slug,slug);
    const saved=await snapshot(await send(page(slug)));
    assert.deepEqual(saved.plan,listed(plan));
    // The contents for a portable copy rebuild the original library exactly.
    const {files,missing}=await (await send(page(slug)+"/files")).json();
    assert.deepEqual([missing,files.map(({id,data})=>[id,data])],
      [[],(plan.library?.items??[]).filter(item=>item.data).map(({id,data})=>[id,data])]);
    assert.equal((await send(page(slug),viewer)).status,403);
    assert.equal((await send("/projects/"+slug,owner,undefined,origin,"pilot")).status,403);
    const edit={revision:saved.edition,plan:{...plan,objective:"Verify the online copy"}};
    assert.equal((await send(page(slug),owner,edit)).status,200);
    assert.equal((await send(page(slug),owner,edit)).status,409);
    assert.equal((await send(api,owner,body)).status,409);
    assert.equal((await snapshot(await send(page(slug)))).plan.objective,edit.plan.objective);
  }
  assert.equal((await (await send(api,owner,{action:"list"})).json()).plans.length,3);
  assert.equal((await db.prepare("SELECT count(*) n FROM workspace_activity WHERE event='create'").first()).n,3);
  assert.equal((await db.prepare("SELECT count(*) n FROM edits").first()).n,3);
  assert.ok((await bucket.list()).objects.length>0);
});

test("invitations require the right account, live membership and an allowed role",async t=>{
  const {send,db,dispose}=await fixture();
  t.after(dispose);
  const plan=examplePlans()[0];
  const {slug}=await (await send(api,owner,{action:"save",plan})).json();
  const issue=(email,role,actor=owner)=>send(api,actor,{action:"invite",email,slug,role});
  const join=(email,code)=>send(api,email,{action:"accept",code});
  const remove=(email,code)=>send(api,owner,{action:"revoke",email,code,slug});
  assert.equal((await issue(viewer,"owner")).status,400);
  assert.equal((await issue("other@example.net","viewer")).status,400);
  assert.equal((await issue(owner,"viewer")).status,400);
  assert.equal((await issue(editor,"contributor",viewer)).status,403);
  const old=await (await issue(viewer,"viewer")).json();
  await db.prepare("UPDATE workspace_invites SET expires=0 WHERE project=?").bind(slug).run();
  assert.equal((await join(viewer,old.code)).status,403);
  for(const [email,role] of [[viewer,"viewer"],[editor,"contributor"]]){
    const {code}=await (await issue(email,role)).json();
    assert.ok(code);
    assert.equal((await remove(email,old.code)).status,409);
    assert.equal((await join("other@example.org",code)).status,403);
    assert.equal((await send(page(slug),email)).status,403);
    assert.equal((await join(email,code)).status,200);
    assert.equal((await join(email,code)).status,403);
    assert.equal((await send(api,email,{action:"members",slug})).status,403);
    const copy=await snapshot(await send(page(slug),email));
    const save=value=>send(page(slug),email,{plan:value,revision:copy.edition});
    assert.equal((await save({...plan,name:"Not permitted"})).status,403);
    copy.plan.tasks[0].name="Contributor task";
    assert.equal((await save(copy.plan)).status,role==="viewer"?403:200);
    assert.equal((await remove(email,code)).status,200);
    assert.equal((await send(page(slug),email)).status,403);
    assert.equal((await save(copy.plan)).status,403);
  }
  assert.equal((await db.prepare("SELECT count(*) n FROM workspace_activity WHERE event='accept'").first()).n,2);
  const pending=await (await issue(viewer,"viewer")).json();
  assert.equal((await remove(viewer,pending.code)).status,200);
  assert.equal((await join(viewer,pending.code)).status,403);
});

test("workspace lists only enabled plans and owner-authorized originals with minimal summaries",async t=>{
  const {send,db,dispose}=await fixture();
  t.after(dispose);
  const [project,campaign,role]=examplePlans();
  project.team[0].teamGroup="Example design";
  const list=async who=>(await send(api,who,{action:"list"})).json();
  for(const [slug,client,active,enabled,grant] of [
    ["building-rudi-projects","rudi",1,1,"owner"],["launch-verification","rudi",1,1,"owner"],
    ["elsewhere","unrelated",1,1,"owner"],["archived","rudi",0,1,"owner"],
    ["removed","rudi",1,0,"owner"],["other-owner","rudi",1,1,"viewer"]
  ]){
    await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'r',?,?)")
      .bind(slug,client,JSON.stringify({...project,name:slug}),active).run();
    await db.prepare("INSERT INTO members VALUES(?,?,?,?),(?,?,'owner',1)").bind(slug,owner,grant,enabled,slug,viewer).run();
  }
  for(const plan of [project,campaign,role])assert.equal((await send(api,owner,{action:"save",plan})).status,200);
  const {plans}=await list(owner);
  assert.equal(plans.length,5);
  assert.equal(plans.find(p=>p.type==="role").finish,null);
  assert.equal(plans.find(p=>p.type==="campaign").finish,"2027-03-31");
  assert.deepEqual(plans.filter(p=>p.original).map(p=>p.slug),["building-rudi-projects","launch-verification"]);
  const first=plans.find(p=>p.original);
  assert.equal(first.total,project.tasks.length);
  assert.equal(first.done,project.tasks.filter(t=>t.status==="Done").length);
  assert.equal(first.blocked,project.tasks.filter(t=>t.status==="Blocked").length);
  assert.equal(first.nextTask.due,project.tasks.filter(t=>t.status!=="Done").map(t=>t.end).sort()[0]);
  assert.deepEqual(first.team,project.team.map(({name,type,role,teamGroup})=>({name,type,role,...(teamGroup?{teamGroup}:{})})));
  assert.doesNotMatch(JSON.stringify(plans),/"(?:document|library|notes|files|access|objective|strategy|comments|skills|edited_by)":/);
  assert.equal((await send(api,owner,{action:"members",slug:first.slug})).status,403);
  assert.deepEqual((await list(viewer)).plans,[]);
  assert.deepEqual(await (await send(api,owner,{action:"identity"})).json(),{email:owner,creator:true});
  const {slug}=plans.find(p=>p.type==="campaign");
  const {code}=await (await send(api,owner,{action:"invite",slug,email:viewer,role:"viewer"})).json();
  assert.deepEqual((await list(viewer)).plans,[]);
  assert.equal((await send(api,viewer,{action:"accept",code})).status,200);
  assert.deepEqual((await list(viewer)).plans.map(p=>p.slug),[slug]);
  assert.equal((await send(api,owner,{action:"revoke",slug,email:viewer,code})).status,200);
  assert.deepEqual((await list(viewer)).plans,[]);
});

test("the dashboard lists a plan exactly when that person can open it",async t=>{
  const {send,db,dispose}=await fixture();
  t.after(dispose);
  const plans=[];
  for(const type of ["campaign","project"])for(const layout of [false,true])
    for(const tools of [null,["deliverables"],["outreach"],["deliverables","outreach"]]){
      const name=[type,layout?"saved layout":"no layout",tools?.join(" and ")??"default tools"].join(", ");
      const {tabs,...base}=createPlan(name,"2026-12",type);
      const plan=layout?{...base,tabs:builtInTabs(base)}:base;
      const saved=await send(api,owner,{action:"save",plan:tools?withCapabilities(plan,tools):plan});
      const {slug}=await saved.json();
      const {code}=await (await send(api,owner,{action:"invite",email:viewer,slug,role:"viewer"})).json();
      assert.equal((await send(api,viewer,{action:"accept",code})).status,200,name);
      plans.push({slug,name});
    }
  // The first pass has no saved tab choice. Each later pass shares a single tab.
  for(const tab of [null,"overview","deliverables","prospects"]){
    if(tab)for(const {slug} of plans)
      await db.prepare(`INSERT INTO project_tab_access(project,email,tabs,revision,changed_by,changed_at)
        VALUES(?,?,?,1,'owner','today') ON CONFLICT(project,email) DO UPDATE SET tabs=excluded.tabs`)
        .bind(slug,viewer,JSON.stringify([tab])).run();
    const rows=(await (await send(api,viewer,{action:"list"})).json()).plans.map(row=>row.slug);
    const listed=plans.filter(({slug})=>rows.includes(slug)).map(plan=>plan.name);
    const opened=[];
    for(const {slug,name} of plans){
      const {status}=await send(page(slug),viewer);
      assert.ok([200,403].includes(status),name);
      if(status===200)opened.push(name);
    }
    // Every plan has an Overview. Only some of them have each tool.
    if(["deliverables","prospects"].includes(tab))assert.ok(opened.length>0&&opened.length<plans.length,tab);
    else assert.equal(opened.length,plans.length);
    assert.deepEqual(listed,opened,"Shared tab: "+tab);
  }
});

test("Operations stay active after all scheduled tasks finish",async()=>{
  const {initiativeStatus}=await import("../initiative-status.mjs");
  const finished={total:3,done:3};
  assert.equal(initiativeStatus(finished,"Automatic","role"),"Active");
  assert.equal(initiativeStatus(finished,"Paused","role"),"Paused");
  assert.equal(initiativeStatus(finished,"Archived","role"),"Archived");
  assert.equal(initiativeStatus(finished,"Automatic","campaign"),"Completed");
  assert.equal(initiativeStatus(null,"Automatic","role"),null);
});

test("workflow decisions require an owner sign-in linked to the named reviewer",async t=>{
  const {send,db,dispose}=await fixture(null,{manager:true});
  t.after(dispose);
  const plan=createPlan("Requests","2027-01","role","Sam");
  const {slug}=await (await send(api,owner,{action:"save",plan})).json();
  const {revision}=await db.prepare("SELECT revision FROM projects WHERE slug=?").bind(slug).first();
  const path=page(slug)+"/workflows";
  const post=(name,args={})=>send(path,owner,{name,args:{revision,requestId:crypto.randomUUID(),...args}});
  const workflow={name:"Decide",inputLabel:"Question",trigger:"New question",steps:[
    {key:"review",name:"Check",assignee:"Sam",instruction:"Decide",output:"Decision",kind:"decision"}]};
  const saved=await post("workflows_save",{workflow});
  assert.equal(saved.status,200);
  const workflowId=(await saved.json()).recordId;
  const started=await post("runs_start",{workflowId,version:1,input:"Request A"});
  const runId=(await started.json()).recordId;
  const review={action:"review",stepKey:"review",result:"Accepted",runId,version:1};
  assert.equal((await post("runs_update",{...review,action:"decline"})).status,409);
  assert.equal((await post("runs_update",review)).status,409);
  await db.prepare("INSERT INTO project_signin_links VALUES(?,?,?,?)").bind(slug,owner,"Sam","verified").run();
  assert.equal((await post("runs_update",review)).status,200);
  const args={runId};
  const read={name:"runs_read",args};
  const response=await send(path,owner,read);
  assert.equal((await response.json()).run.steps[0].result,"Accepted");
  assert.equal((await send(path,viewer,read)).status,403);
  assert.equal((await send(path,owner,read,"https://other.example")).status,403);
  assert.equal((await send(path,owner,read,origin,"pilot")).status,401);
  assert.equal((await send(path,owner,{name:"runs_read",args:{runId,revision}})).status,409);
});
