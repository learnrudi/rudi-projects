import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {identityFixture,alternate} from "../identity-fixture.mjs";
import {owner,viewer} from "../mcp-fixture.mjs";
import {holdKey} from "../recovery-gate.mjs";
import {readFileBytes,hydrate,fileKey} from "../storage.mjs";
import {publicPlan} from "../portal-view.mjs";
import {validateWriterPlan} from "../remote-mcp/writer-deploy.mjs";
import {portalWrites,writerPin} from "../remote-mcp/portal-writer.mjs";
import {newPlan} from "../../src/initiative-actions.mjs";

async function setup(t){
  const f=await identityFixture(t,true);
  const {peer,route,client}=f;
  for(const file of ["manager","activity","portal"]){
    const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await peer.prepare(statement).run();
  }
  const sample=JSON.stringify(newPlan({name:"Approved",type:"project",month:"2027-01"}));
  for(const [slug,clientId,role] of [[route.slug,route.client,"owner"],["private",route.client,"owner"],
      ["viewer",route.client,"viewer"],["outside","other","owner"]]){
    await peer.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'rev',?,1)")
      .bind(slug,clientId,sample).run();
    await peer.prepare("INSERT INTO members VALUES(?,?,?,1)").bind(slug,owner,role).run();
  }
  const a=await client(owner),organization=route.id;
  const select=async slug=>({organization,revision:"rev",id:await peer.prepare("SELECT plan_uuid FROM plan_ids WHERE project=?").bind(slug).first("plan_uuid")});
  const snapshot=async()=>peer.prepare("SELECT * FROM projects WHERE slug='private'").first();
  return {...f,a,select,organization,snapshot,ref:await select("private")};
}
const create={type:"project",name:"Private sample",month:"2027-01",requestId:"new-private"};
const file={requestId:"file-text",filename:"memo.md",text:"Only the owner should see this."};
const deny=async(a,name,args)=>assert.ok((await a.call(name,args)).isError,name);

test("writer is scoped to the selected owner, with private creation, audited edits, assignment, status and replay",async t=>{
  const {organization,ref,a,db,peer,route,token,send}=await setup(t);
  const ctx=await a.read("workspace_switch",{organization});
  assert.equal(ctx.readOnly,false);
  assert.deepEqual(ctx.writes,portalWrites);
  assert.ok(!ctx.writes.includes("runs_start"));
  await deny(a,"operations_discover",{organization});
  await deny(a,"initiatives_create",{...create,organization,type:"operation",requestId:"portal-operation"});
  assert.equal((await a.read("workspace_context",{organization})).managementFields,undefined);
  assert.equal((await a.read("workspace_organizations")).organizations[1].readOnly,false);
  assert.equal((await send(await token(viewer))).status,403);
  const request={...create,organization};
  const count=()=>peer.prepare("SELECT count(*) AS n FROM projects").first("n");
  assert.ok((await a.read("initiatives_create",{...request,preview:true})).preview);
  assert.equal(await count(),4);
  const created=await a.read("initiatives_create",request);
  assert.equal((await a.read("initiatives_create",request)).id,created.id);
  await deny(a,"initiatives_create",{...request,name:"collision"});
  assert.equal(await count(),5);
  const inserted=await peer.prepare(`SELECT p.slug,m.email,e.actor FROM projects p JOIN members m ON m.project=p.slug
    JOIN edits e ON e.project=p.slug AND e.revision=p.revision WHERE p.revision=?`).bind(created.revision).first();
  assert.match(inserted.slug,/^mcp-[a-f0-9]{60}$/);
  assert.equal(inserted.email,owner);
  assert.ok(inserted.actor);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM projects").first("n"),0);
  const profile={...ref,requestId:"person-1",member:{name:"Sam",type:"human",role:"Reviewer"}};
  const {revision}=await a.read("teams_member_save",profile);
  const task={...ref,revision,requestId:"task-test",task:{name:"Check",assignee:"Sam",start:"2027-01-12"}};
  const saved=await a.read("tasks_save",task);
  assert.equal((await a.read("tasks_save",task)).duplicate,true);
  assert.equal((await a.read("teams_inbox",{organization,id:ref.id,name:"Sam"})).items[0].id,saved.taskId);
  await deny(a,"tasks_save",{...task,requestId:"stale-request"});
  const next=await a.read("initiatives_update",{...ref,revision:saved.revision,requestId:"update-name",name:"Revised"});
  await a.read("initiatives_update",{...ref,revision:next.revision,requestId:"status-change",status:"Paused"});
  const result=await a.read("initiatives_read",{id:ref.id,organization});
  assert.equal(result.name,"Revised");
  assert.equal(result.status,"Paused");
  assert.equal(await peer.prepare("SELECT count(*) AS n FROM plan_activity WHERE project='private'").first("n"),4);
  assert.equal(await peer.prepare("SELECT revision FROM projects WHERE slug=?").bind(route.slug).first("revision"),"rev");
  assert.equal(await peer.prepare("SELECT count(*) AS n FROM viewer_access").first("n"),0);
});

test("file previews are inert, byte integrity, immutable replacement, task link, retry and private audit",async t=>{
  const {ref,a,bucket,snapshot,peer,organization}=await setup(t);
  const save=patch=>a.read("documents_save",{...ref,...file,...patch});
  const preview=await save({preview:true});
  assert.equal((await snapshot()).revision,"rev");
  assert.equal(await bucket.head(fileKey("private",preview.digest)),null);
  const doc=await save({sha256:preview.digest});
  assert.equal(doc.digest,preview.digest);
  assert.equal((await save({sha256:preview.digest})).duplicate,true);
  const task=await a.read("tasks_save",{...ref,revision:doc.revision,requestId:"task-for-link",task:{name:"Review",start:"2027-01-02"}});
  const linked=await a.read("documents_save",{...ref,documentId:doc.documentId,taskId:task.taskId,revision:task.revision,requestId:"link-doc"});
  const data="A".repeat(40000);
  const changed=await save({revision:linked.revision,requestId:"replace-file",documentId:doc.documentId,
    text:undefined,base64:btoa(data)});
  const items=await a.read("documents_list",{organization,id:ref.id,taskId:task.taskId});
  assert.equal(items.items[0].id,doc.documentId);
  assert.equal(items.revision,changed.revision);
  assert.equal(new TextDecoder().decode(await readFileBytes(bucket,"private",doc.digest)),file.text);
  const restored=await hydrate(bucket,"private",(await snapshot()).document);
  assert.equal(atob(restored.library.items[0].data),data);
  const audit=await peer.prepare("SELECT details FROM plan_activity WHERE revision=?").bind(changed.revision).first("details");
  assert.equal(JSON.parse(audit).previousDigest,doc.digest);
  assert.equal(JSON.parse(audit).digest,changed.digest);
  assert.ok(!audit.includes(data));
});

test("reject stale, malformed, unowned, wrong organization, missing grants, corrupt files and recovery holds",async t=>{
  const {ref,a,bucket,peer,db,route,select,snapshot}=await setup(t);
  for(const patch of [{organization:undefined},{organization:"rudi"},{organization:crypto.randomUUID()},
    await select("outside"),await select("viewer"),{revision:"stale"},{sha256:"f".repeat(64)},
    {filename:"../file.txt"},{filename:"memo.pdf"},{documentId:"unknown"},{taskId:"unknown"},{base64:"YQ=="},
    {text:undefined,base64:"?!"},{text:"a".repeat(1048577)}])
    await deny(a,"documents_save",{...ref,...file,...patch});
  const request={...ref,...file};
  const {digest}=await a.read("documents_save",{...request,preview:true});
  const target=fileKey("private",digest);
  assert.equal(await bucket.head(target),null);
  await bucket.put(holdKey,"hold");
  await deny(a,"documents_save",request);
  await bucket.delete(holdKey);
  for(const project of [route.slug,"private"]){
    await peer.prepare("UPDATE members SET enabled=0 WHERE project=?").bind(project).run();
    await deny(a,"documents_save",request);
    await peer.prepare("UPDATE members SET enabled=1 WHERE project=?").bind(project).run();
  }
  await db.prepare("UPDATE workspace_memberships SET enabled=0").run();
  await deny(a,"documents_save",request);
  await db.prepare("UPDATE workspace_memberships SET enabled=1").run();
  assert.equal(await bucket.head(target),null);
  await bucket.put(target,"wrong");
  await deny(a,"documents_save",request);
  assert.equal(await (await bucket.get(target)).text(),"wrong");
  assert.equal((await snapshot()).revision,"rev");
});

test("alternate proof is rechecked, receipt failure rolls back D1, revocation blocks retries",async t=>{
  const {ref,a,client,visit,db,peer,snapshot}=await setup(t);
  await visit(owner,"step=start&attempt=");
  const attempt=(await (await visit(alternate)).text()).match(/name="attempt" value="([^"]+)"/)[1];
  assert.equal((await visit(alternate,"step=confirm&attempt="+attempt)).status,303);
  const b=await client(alternate);
  await peer.prepare("CREATE TRIGGER fail BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'blocked'); END").run();
  await deny(a,"documents_save",{...ref,...file});
  assert.equal((await snapshot()).revision,"rev");
  await peer.prepare("DROP TRIGGER fail").run();
  const saved=await b.read("documents_save",{...ref,...file});
  assert.equal((await snapshot()).edited_by,"alternate-user");
  assert.equal((await a.read("documents_save",{...ref,...file})).appliedRevision,saved.revision);
  await db.prepare("UPDATE mcp_identity_links SET state='revoked'").run();
  await assert.rejects(b.call("documents_save",{...ref,...file}));
});

test("release approval is pinned to one enrollment, owner generation, audience and proof",async()=>{
  const p={id:crypto.randomUUID()};
  const plan={organization:p.id},proof="reviewed";
  validateWriterPlan("--plan-writer-owner",plan,p);
  validateWriterPlan("--verify-writer-owner",plan,p);
  for(const mode of ["--update-writer-owner","--rollback-writer-owner"]){
    validateWriterPlan(mode,{...plan,proof},p,proof);
    for(const input of [plan,{...plan,proof:"old"},{organization:crypto.randomUUID(),proof},{...plan,proof,db:"other"}])
      assert.throws(()=>validateWriterPlan(mode,input,p,proof));
  }
  assert.throws(()=>validateWriterPlan("--update-mcp-owner",plan,p));
  const env={MCP_PORTAL:JSON.stringify(p),MCP_GENERATION:"linked",MCP_AUD:"dedicated"};
  const pin=await writerPin(env);
  for(const field of Object.keys(env))assert.notEqual(await writerPin({...env,[field]:"other"}),pin);
});

test("private changes on the reviewed project do not add viewer fields, profiles or documents",async t=>{
  const {a,peer,route,select}=await setup(t);
  const ref=await select(route.slug);
  const saved=await a.read("tasks_save",{...ref,requestId:"new-task",task:{name:"Private work",notes:"Private note",start:"2027-01-12"}});
  const uploaded=await a.read("documents_save",{...ref,...file,revision:saved.revision,taskId:saved.taskId});
  const record=await peer.prepare("SELECT document FROM projects WHERE slug=?").bind(route.slug).first("document");
  const review={workspace:{documents:[{title:"Approved PDF"}],team:[]},rows:[]};
  const view=publicPlan({review,meetings:[]},JSON.parse(record));
  assert.deepEqual(view.workspace.documents,review.workspace.documents);
  assert.deepEqual(view.rows,[]);
  for(const privateValue of ["Private work","Private note",file.filename,uploaded.digest,uploaded.documentId])
    assert.ok(!JSON.stringify(view).includes(privateValue));
  await peer.prepare("INSERT INTO viewer_access(project,email,member,tabs) VALUES(?,?,?,?)")
    .bind(route.slug,viewer,"Unlinked","[]").run();
  await deny(a,"teams_member_save",{...ref,revision:uploaded.revision,requestId:"no-links",member:{name:"Unlinked",type:"human"}});
  assert.equal(await peer.prepare("SELECT revision FROM projects WHERE slug=?").bind(route.slug).first("revision"),uploaded.revision);
});
