import test from "node:test";
import assert from "node:assert/strict";
import {identityFixture} from "../identity-fixture.mjs";
import {owner} from "../mcp-fixture.mjs";
import {versionRequest} from "../initiative-versions.mjs";
import {upgradeD1Schema} from "../schema-upgrades.mjs";

const request=()=>({requestId:crypto.randomUUID()});

test("unversioned Owner receipts also require current account access",async t=>{
  const {db,client}=await identityFixture(t,true);
  const {read,call}=await client();
  const {id,revision}=await read("initiatives_create",{organization:"rudi",...request(),name:"Garden",
    type:"project",month:"2027-04",supervisor:"Ari"});
  const change={organization:"rudi",id,revision,...request(),task:{name:"Plant",start:"2027-04-01"}};
  const saved=await read("tasks_save",change);
  const enable=value=>db.prepare("UPDATE organization_accounts SET enabled=? WHERE organization='rudi' AND email=?")
    .bind(value,owner).run();
  await enable(0);
  const denied=await call("tasks_save",change);
  assert.ok(denied.isError);
  assert.ok(!JSON.stringify(denied).includes(saved.taskId));
  await enable(1);
  assert.equal((await read("tasks_save",change)).appliedRevision,saved.revision);
});

for(const type of ["project","campaign","operation"]){
  test(type+" Owner MCP stays on Current and detects both stale revisions and new checkpoints",checkCurrent);

  async function checkCurrent(t){
    const {db,client,route}=await identityFixture(t,true);
    const {read,call}=await client();
    const {id}=await read("initiatives_create",{organization:"rudi",...request(),name:"Workshop",
      type,month:"2027-04",supervisor:"Ari"});
    const target={organization:"rudi",id};
    const {project:slug}=await db.prepare("SELECT project FROM plan_ids WHERE plan_uuid=?").bind(id).first();
    const env={CLIENT:"rudi",DB:db,WORKSPACE_OWNER:owner};
    const actor={email:owner,sub:"example"};
    const web=async input=>{
      const result=await versionRequest(env,actor,slug,input);
      assert.equal(result.status,200);
      return result.data;
    };
    const brief=()=>read("initiatives_read",target);
    const {revision,versionContext}=await brief();
    assert.equal(versionContext,undefined);
    await upgradeD1Schema(db,"rudi");
    const live=await brief();
    assert.deepEqual(live.versionContext,{target:"current",revision,latestVersion:0,label:null,changedSinceVersion:null});
    const task={name:"Print guides",start:"2027-04-01"};
    const first={...target,...request(),revision,task,expectedVersion:0};
    assert.equal((await read("tasks_save",{...first,preview:true})).preview,true);
    const save={action:"save",revision,head:0,label:"One event",reason:"Initial scope"};
    await web(save);
    assert.ok((await call("tasks_save",first)).isError);
    const pin={target:"current",revision,latestVersion:1,label:"One event",changedSinceVersion:false};
    for(const name of ["initiatives_read","tasks_list","initiatives_report","teams_inbox"]){
      const data=await read(name,name==="teams_inbox"?{...target,name:"Ari"}:target);
      assert.deepEqual(data.versionContext,pin);
      assert.ok(!JSON.stringify(data).includes("Initial scope"));
    }
    assert.ok((await call("tasks_save",{...first,revision:"history-1",expectedVersion:1})).isError);
    assert.ok((await call("tasks_save",{...first,organization:route.id,expectedVersion:1})).isError);
    assert.ok((await call("tasks_save",{...first,expectedVersion:1,version:1})).isError);
    const later={...target,...request(),revision,objective:"Two workshops",expectedVersion:1};
    const updated=await read("initiatives_update",later);
    assert.ok((await call("tasks_save",{...first,expectedVersion:1})).isError);
    assert.deepEqual((await brief()).versionContext,{...pin,revision:updated.revision,changedSinceVersion:true});
    const from={head:1,revision:updated.revision,from:1};
    const {snapshot}=await web({...from,action:"view"});
    assert.equal(snapshot.brief.objective,"");
    assert.equal((await brief()).objective,"Two workshops");
    const {review}=await web({...from,action:"preview"});
    const restored=await web({...from,action:"restore",review,reason:"One event is enough"});
    assert.ok((await call("tasks_save",{...first,revision:updated.revision,expectedVersion:1})).isError);
    assert.deepEqual((await brief()).versionContext,{...pin,revision:restored.revision,latestVersion:3,label:"Restored from V1"});
    const fresh={...first,...request(),revision:restored.revision,expectedVersion:3};
    const applied=await read("tasks_save",fresh);
    assert.ok(applied.taskId);
    assert.ok((await read("tasks_save",fresh)).duplicate);
    const setAccount=enabled=>db.prepare("UPDATE organization_accounts SET enabled=? WHERE organization='rudi' AND email=?")
      .bind(enabled,owner).run();
    await setAccount(0);
    const denied=await call("tasks_save",fresh);
    assert.ok(denied.isError);
    assert.ok(!JSON.stringify(denied).includes(applied.taskId));
    await setAccount(1);
    assert.equal((await read("tasks_save",fresh)).appliedRevision,applied.revision);
    assert.ok((await call("tasks_save",{...fresh,expectedVersion:1})).isError);
    assert.equal((await read("tasks_list",target)).items.length,1);
    const changed=await brief();
    const metadata={revision:changed.revision,head:3,from:3};
    await web({...metadata,action:"rename",label:"First workshop"});
    assert.equal((await brief()).versionContext.label,"First workshop");
    await web({...metadata,action:"trash"});
    assert.deepEqual((await brief()).versionContext,{...live.versionContext,revision:changed.revision});
    const edit={...target,...request(),revision:changed.revision,objective:"Add a workshop",expectedVersion:3};
    assert.ok((await call("initiatives_update",edit)).isError);
    const saved=await read("initiatives_update",{...edit,expectedVersion:0});
    await web({...metadata,revision:saved.revision,action:"recover",from:0});
    assert.equal((await brief()).versionContext.label,"First workshop");
    await db.prepare("UPDATE members SET role='viewer' WHERE project=?").bind(slug).run();
    assert.equal((await brief()).versionContext,undefined);
  }
}
