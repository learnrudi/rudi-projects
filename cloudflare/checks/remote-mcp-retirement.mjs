import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fixture,owner,viewer} from "../mcp-fixture.mjs";
import {createPlan,changeRetirement} from "../../src/plan.mjs";
import {saveTask} from "../../src/initiative-actions.mjs";

function sample(){
  let plan=createPlan("Library review","2027-01");
  for(const name of ["Withdrawn","Active"])plan=saveTask(plan,{name,start:"2027-01-05"});
  const [hidden,active]=plan.tasks.map(t=>t.id);
  const items=["first","mixed","last"].map(id=>({id,title:"Guide "+id,url:"https://example.org/"+id}));
  const link=(taskId,documentId)=>({taskId,documentId});
  plan.library={folders:[],items,taskLinks:[
    link(hidden,"first"),link(hidden,"mixed"),link(active,"mixed"),link(active,"last")
  ]};
  plan=changeRetirement(plan,hidden,{retireReason:"Private reason",retiredBy:"Owner",replacementId:active});
  return {hidden,active,document:JSON.stringify(plan)};
}

for(const entry of ["owner","hosted"])test(entry+" MCP keeps shared documents but limits task links to visible work",async t=>{
  const {mf,client}=await fixture(t,entry);
  const db=await mf.getD1Database("DB");
  for(const file of ["schema","workspace","activity","manager"]){
    const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  const {hidden,active,document}=sample();
  const slug="w-"+"a".repeat(64);
  const native=entry==="owner",email=native?owner:viewer;
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,'rudi-online','r1',?,1)",slug,document);
  await run("INSERT INTO members VALUES(?,?,'owner',1)",slug,email);
  const id=await db.prepare("SELECT plan_uuid FROM plan_ids WHERE project=?").bind(slug).first("plan_uuid");
  const {read,call}=await client(email);
  const tool=native?"documents_list":"projects_documents";
  const ref=native?{organization:"rudi",id}:{id};
  const docs=args=>read(tool,{...ref,...args});
  assert.equal((await docs({taskId:hidden})).total,2);

  await run("INSERT INTO project_tab_access VALUES(?,?,NULL,'[]',1,'test','now')",slug,email);
  for(const [role,tab] of [["viewer","tasks"],["contributor","gantt"]]){
    await run("UPDATE members SET role=?",role);
    await run("UPDATE project_tab_access SET tabs=?",JSON.stringify([tab,"library"]));
    const first=await docs({limit:1});
    assert.equal(first.total,3);
    assert.deepEqual(first.items[0].taskIds,[]);
    const rest=await docs({query:"Guide",offset:1,limit:2});
    assert.deepEqual(rest.items.map(item=>[item.id,item.taskIds]),[["mixed",[active]],["last",[active]]]);
    const page=await docs({taskId:hidden,offset:1,limit:1});
    assert.equal(page.total,0);
    assert.deepEqual(page,await docs({taskId:"missing",offset:1,limit:1}));
    assert.deepEqual((await docs({taskId:hidden})).items,[]);
    const linked=await docs({taskId:active,offset:1,limit:1});
    assert.equal(linked.total,2);
    assert.equal(linked.items[0].id,"last");
  }
  await run("UPDATE project_tab_access SET tabs='[\"library\"]'");
  assert.ok((await docs({})).items.every(item=>!("taskIds" in item)));
  assert.ok((await call(tool,{...ref,taskId:hidden})).isError);
  await run("UPDATE members SET role='owner'");
  assert.deepEqual((await docs({taskId:hidden})).items.map(item=>item.id),["first","mixed"]);
  assert.equal(await db.prepare("SELECT document FROM projects").first("document"),document);
});
