import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
import {request} from "node:http";
import {serve} from "../src/serve.mjs";
import {workspace} from "../src/workspace.mjs";
import {build} from "../scripts/package.mjs";
import {encodePlan} from "../src/plan.mjs";

async function editor(t){
  const dir=mkdtempSync(join(tmpdir(),"prerequisite-editor-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=workspace(dir,{});
  const add=(id,name)=>{
    const {revision}=run("create",{id,name,type:"project",month:"2027-02"});
    return run("task",{id,revision,task:{name:name+" work",start:"2027-02-08",end:"2027-02-12",notes:"Private note"}}).plan.tasks[0].id;
  };
  const build=add("harbor","Harbor"),grant=add("permit","Permit");
  add("other","Other");
  let url;
  const server=serve(run,"harbor",value=>{url=value});
  t.after(()=>server.close());
  await once(server,"listening");
  const origin=new URL(url).origin;
  const get=path=>fetch(url+path);
  const post=(path,body,from=origin)=>fetch(url+path,{method:"POST",headers:{origin:from,"content-type":"application/json"},body:JSON.stringify(body)});
  return {dir,run,build,grant,url,get,post,file:id=>join(dir,id+".rudi.json")};
}
const linked=(plan,id,ref)=>({...plan,tasks:plan.tasks.map(t=>t.id===id?{...t,prerequisites:[ref]}:t)});

test("the local editor lists other projects, offers their work and reads links fresh",async t=>{
  const {run,build,grant,get,post}=await editor(t);
  assert.deepEqual(await (await get("/prerequisites/projects")).json(),{projects:[{id:"other",name:"Other"},{id:"permit",name:"Permit"}]});
  const chosen=await (await post("/prerequisites/projects",{project:"permit"})).json();
  assert.deepEqual(chosen.tasks,[{id:grant,name:"Permit work",group:"Planning",kind:"work",status:"Planned",owner:"",start:"2027-02-08",due:"2027-02-12"}]);
  assert.deepEqual([chosen.project,chosen.projectName,chosen.revision],["permit","Permit",run("read",{id:"permit"}).revision]);
  const {plan,revision}=run("read",{id:"harbor"});
  const next=linked(plan,build,{workspace:chosen.workspace,project:"permit",task:grant});
  assert.deepEqual(await (await post("/prerequisites/check",{revision,plan:next})).json(),{ok:true});
  assert.equal(run("read",{id:"harbor"}).revision,revision,"A check never saves");
  assert.equal((await post("",{revision,plan:next})).status,200);
  const {reads}=await (await get("/prerequisites")).json();
  assert.deepEqual(reads.map(({workspace,revision:source,...rest})=>rest),
    [{project:"permit",task:grant,projectName:"Permit",name:"Permit work",kind:"work",status:"Planned",owner:"",start:"2027-02-08",due:"2027-02-12"}]);
  assert.equal((await get("/prerequisites")).headers.get("cache-control"),"no-store");
});

test("a refused link explains itself before saving, without file paths",async t=>{
  const {run,dir,build,grant,get,post,file}=await editor(t);
  const {workspace:folder}=await (await post("/prerequisites/projects",{project:"permit"})).json();
  const permit=run("read",{id:"permit"});
  run("prerequisite",{id:"permit",revision:permit.revision,taskId:grant,prerequisite:{project:"harbor",task:build}});
  const {plan,revision}=run("read",{id:"harbor"});
  const check=async(next,at=revision)=>{
    const response=await post("/prerequisites/check",{revision:at,plan:next});
    const {error}=await response.json();
    assert.equal(response.status,409);
    assert.ok(!error.includes(dir));
    return error;
  };
  const ref={workspace:folder,project:"permit",task:grant};
  assert.match(await check(linked(plan,build,ref)),/cycle/);
  assert.match(await check(linked(plan,build,{...ref,task:"missing"})),/can't be found/);
  assert.match(await check(plan,"old"),/changed elsewhere/);
  // An unreadable project is left out of every answer.
  renameSync(file("permit"),join(dir,"permit.old"));
  assert.deepEqual((await (await get("/prerequisites/projects")).json()).projects.map(p=>p.id),["other"]);
  const missing=await post("/prerequisites/projects",{project:"permit"});
  assert.equal(missing.status,409);
  assert.doesNotMatch(await missing.text(),/ENOENT|rudi\.json/);
});

test("editor routes reject other sites, methods and paths",async t=>{
  const {post,get,url}=await editor(t);
  assert.equal((await post("/prerequisites/projects",{project:"permit"},"https://example.org")).status,403);
  assert.equal((await post("/prerequisites/check",{},"https://example.org")).status,403);
  assert.equal((await fetch(url+"/prerequisites",{method:"DELETE"})).status,405);
  assert.equal((await get("/prerequisites/check")).status,405);
  for(const path of ["/prerequisites/projects/permit","/prerequisites/../permit","/prerequisites?x=1"])assert.equal((await get(path)).status,404,path);
  for(const project of ["harbor","../permit","",7,null])assert.equal((await post("/prerequisites/projects",{project})).status,409,String(project));
});

// The browser follows the redirect itself. Here each step is checked.
const visit=url=>fetch(url,{redirect:"manual"});
const baseline=async page=>JSON.parse((await page.text()).match(/id="baseline">([^<]+)<\/script>/)[1]);

test("a saved link opens its exact source task at that project's own private address",async t=>{
  const {run,dir,build,grant,url,get}=await editor(t);
  const {plan}=run("prerequisite",{id:"harbor",revision:run("read",{id:"harbor"}).revision,taskId:build,prerequisite:{project:"permit",task:grant}});
  const {workspace:folder}=plan.tasks[0].prerequisites[0];
  const source="/source/"+[folder,"permit",grant].join("/");
  const opened=await visit(url+source);
  assert.equal(opened.status,303);
  const target=opened.headers.get("location"),[path,hash]=target.split("#");
  assert.match(path,/^\/plan\/[0-9a-f-]{36}$/);
  assert.equal(hash,"task-"+grant);
  assert.notEqual(new URL(url).pathname,path);
  for(const text of [target,await opened.text()])assert.ok(!text.includes(dir)&&!/permit/i.test(text));
  assert.equal(opened.headers.get("cache-control"),"no-store");
  const address=new URL(path,url).href;
  const page=await fetch(address);
  assert.equal(page.headers.get("x-frame-options"),"DENY");
  const {plan:shown,edition}=await baseline(page);
  assert.deepEqual([shown.name,edition],["Permit",run("read",{id:"permit"}).revision]);
  // One address for each project, however often it is opened.
  assert.equal((await visit(url+source)).headers.get("location"),target);
  // Following a link back lands on the first address again, not on a second copy.
  const order=run("task",{id:"harbor",revision:run("read",{id:"harbor"}).revision,task:{name:"Order timber",start:"2027-02-09"}}).plan.tasks.at(-1).id;
  const fee=run("task",{id:"permit",revision:edition,task:{name:"Pay the fee",start:"2027-02-10"}});
  const back=run("prerequisite",{id:"permit",revision:fee.revision,taskId:fee.plan.tasks.at(-1).id,prerequisite:{project:"harbor",task:order}});
  const [ref]=back.plan.tasks.at(-1).prerequisites;
  assert.equal((await visit(address+"/source/"+Object.values(ref).join("/"))).headers.get("location"),new URL(url).pathname+"#task-"+order);
  // The opened address keeps every protection the first one has.
  const save=(origin,revision=edition)=>fetch(address,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({revision,plan:shown})});
  assert.equal((await save("https://example.org")).status,403);
  assert.equal((await save(new URL(url).origin,"old")).status,409);
  assert.equal((await fetch(address+"/task-manager")).status,200);
  const status=await new Promise(resolve=>request(address,{headers:{host:"example.org"}},response=>{response.resume();resolve(response.statusCode)}).end());
  assert.equal(status,404);
  for(const [method,expected] of [["POST",405],["DELETE",405]])assert.equal((await fetch(url+source,{method})).status,expected);
  assert.equal((await get("/prerequisites")).status,200);
});

test("only a saved link that can be read now opens anything",async t=>{
  const {run,dir,build,grant,url,file}=await editor(t);
  const other=run("read",{id:"other"}).plan.tasks[0].id;
  const {plan}=run("prerequisite",{id:"harbor",revision:run("read",{id:"harbor"}).revision,taskId:build,prerequisite:{project:"permit",task:grant}});
  const {workspace:folder}=plan.tasks[0].prerequisites[0];
  const good=[folder,"permit",grant];
  const refused=async parts=>{
    const response=await visit(url+"/source/"+parts.join("/")),text=await response.text();
    assert.deepEqual([response.status,text],[404,"Unavailable"],parts.join("/"));
    assert.equal(response.headers.get("location"),null);
  };
  // Readable but not linked, names in place of IDs, another folder's ID and odd paths.
  await refused([folder,"other",other]);
  await refused([folder,"permit","Permit work"].map(encodeURIComponent));
  await refused(["0b9f7a52-6f0e-4c39-9d1b-2f1f3f0c1a77","permit",grant]);
  for(const parts of [[],[folder],[folder,"permit"],[...good,"more"],[folder,"..","permit",grant],[folder,"permit",grant+"?x=1"]])await refused(parts);
  const target=(await visit(url+"/source/"+good.join("/"))).headers.get("location").split("#")[0],address=new URL(target,url).href;
  // A deleted task, then a project that is gone. An opened address never offers a blank plan in its place.
  const raw=readFileSync(file("permit"),"utf8");
  const permit=run("read",{id:"permit"});
  run("replace",{id:"permit",revision:permit.revision,plan:{...permit.plan,tasks:[]}});
  await refused(good);
  renameSync(file("permit"),join(dir,"permit.old"));
  await refused(good);
  const gone=await fetch(address);
  assert.deepEqual([gone.status,await gone.text()],[404,"Unavailable"]);
  const create=await fetch(address,{method:"POST",headers:{origin:new URL(url).origin,"content-type":"application/json"},body:JSON.stringify({revision:null,plan:permit.plan})});
  assert.equal(create.status,409);
  assert.equal(existsSync(file("permit")),false);
  writeFileSync(file("permit"),raw);
  assert.equal((await visit(url+"/source/"+good.join("/"))).status,303);
  // Unlinking closes the way in as well.
  run("prerequisite",{id:"harbor",revision:run("read",{id:"harbor"}).revision,taskId:build,prerequisite:{project:"permit",task:grant},operation:"remove"});
  await refused(good);
});

test("a source in a registered folder opens only for a session that follows registrations",async t=>{
  const root=mkdtempSync(join(tmpdir(),"prerequisite-registered-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const [here,there]=["plans","city"].map(name=>{mkdirSync(join(root,name));return join(root,name)});
  const add=(run,id)=>{
    const {revision}=run("create",{id,name:id+" project",type:"project",month:"2027-02"});
    return run("task",{id,revision,task:{name:id+" work",start:"2027-02-08"}}).plan.tasks[0].id;
  };
  const wide=workspace(here,{permit:there}),build=add(wide,"harbor"),grant=add(workspace(there,{}),"permit");
  const {plan}=wide("prerequisite",{id:"harbor",revision:wide("read",{id:"harbor"}).revision,taskId:build,prerequisite:{project:"permit",task:grant}});
  const source="/source/"+Object.values(plan.tasks[0].prerequisites[0]).join("/");
  const open=async run=>{
    let url;
    const server=serve(run,"harbor",value=>{url=value});
    t.after(()=>server.close());
    await once(server,"listening");
    return {url,response:await visit(url+source)};
  };
  const {url,response}=await open(wide);
  assert.equal(response.status,303);
  const address=new URL(response.headers.get("location"),url).href.split("#")[0],page=await fetch(address);
  const html=await page.clone().text();
  assert.equal((await baseline(page)).plan.name,"permit project");
  for(const dir of [root,here,there])assert.ok(!html.includes(dir));
  // A damaged source says the same thing as a missing one.
  writeFileSync(join(there,"permit.rudi.json"),"{damaged");
  for(const target of [address,url+source]){
    const result=await visit(target);
    assert.deepEqual([result.status,await result.text()],[404,"Unavailable"]);
  }
  assert.equal((await open(workspace(here,{}))).response.status,404,"A direct session stays in its folder");
});

test("a reviewed export carries no link and never suggests held work next",async t=>{
  const {run,build:dock,grant}=await editor(t);
  let {revision}=run("read",{id:"harbor"});
  ({revision}=run("task",{id:"harbor",revision,task:{name:"Order timber",start:"2027-02-09"}}));
  const later=run("read",{id:"harbor"}).plan.tasks[1].id;
  const page=()=>{
    const {plan}=run("read",{id:"harbor"});
    const activities=plan.tasks.map(t=>({id:t.id,kind:"work",title:"Reviewed",group:"Plan",team:"Crew"}));
    const html=build({snapshot:encodePlan(plan,"harbor"),profile:{client:"Example",title:"Harbor",period:"Pilot",updated:"2027-01-05",activities,workspace:{}}});
    return {html,data:JSON.parse(html.split('id="schedule-data">')[1].split("</script>")[0])};
  };
  const permit=run("member",{id:"permit",revision:run("read",{id:"permit"}).revision,member:{name:"Mira Sol",type:"human"}});
  run("task",{id:"permit",revision:permit.revision,task:{id:grant,assignee:"Mira Sol"}});
  const before=page();
  assert.equal(Object.hasOwn(before.data,"next"),false);
  run("prerequisite",{id:"harbor",revision,taskId:dock,prerequisite:{project:"permit",task:grant}});
  const after=page();
  assert.deepEqual(after.data,{...before.data,next:later});
  assert.ok(!after.html.includes(grant));
  assert.doesNotMatch(JSON.stringify(after.data),/permit|rerequisite|Unavailable|Mira|on hold/i);
  // Neither the signs nor the way into another project are part of a reviewed page.
  assert.doesNotMatch(after.html,/\/source\/|function markHeldRows|Mira Sol/);
  assert.ok(readFileSync("index.html","utf8").length>0);
});
