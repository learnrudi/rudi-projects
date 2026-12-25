import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,renameSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";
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
  const before=page();
  assert.equal(Object.hasOwn(before.data,"next"),false);
  run("prerequisite",{id:"harbor",revision,taskId:dock,prerequisite:{project:"permit",task:grant}});
  const after=page();
  assert.deepEqual(after.data,{...before.data,next:later});
  assert.ok(!after.html.includes(grant));
  assert.doesNotMatch(JSON.stringify(after.data),/permit|rerequisite|Unavailable/i);
  assert.ok(readFileSync("index.html","utf8").length>0);
});
