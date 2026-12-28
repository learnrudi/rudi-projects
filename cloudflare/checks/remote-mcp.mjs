import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Client,StreamableHTTPClientTransport} from "@modelcontextprotocol/client";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {bundleMcp} from "../remote-mcp/bundle.mjs";
import {synthetic} from "../remote-mcp/synthetic.mjs";
import {holdKey} from "../recovery-gate.mjs";

const issuer="https://fixture.cloudflareaccess.com";
const owner="person@learnrudi.com",viewer="reader@learnrudi.com";
const json={"content-type":"application/json",accept:"application/json, text/event-stream"};
const body=JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list",params:{}});
async function fixture(t,entry="pilot"){
  const hosted=entry==="hosted",real=entry==="owner";
  const url="https://"+(real?"workspace-mcp":hosted?"mcp.workspace":"workspace-mcp-staging")+".learnrudi.com/mcp";
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256",use:"sig"};
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,script:await bundleMcp(entry),compatibilityDate:"2026-08-01",
    ...(hosted||real?{d1Databases:["DB"],r2Buckets:["FILES"]}:{}),
    bindings:{MCP_AUD:"remote",ACCESS_ISSUER:issuer,...(hosted?
      {CLIENT:"rudi",WORKSPACE_AUD:"web",WORKSPACE_OWNER:owner,WORKSPACE_DOMAIN:"learnrudi.com"}:{MCP_OWNER:owner,...(real?{MCP_SCOPE:"rudi-online-owner"}:{})})},
    outboundService(req){
      assert.equal(req.url,issuer+"/cdn-cgi/access/certs");
      return Response.json({keys:[jwk]});
    }
  }));
  t.after(()=>mf.dispose());
  const token=(email=owner,changes={})=>new SignJWT({iss:issuer,sub:"user",aud:["remote"],email,type:"app",...changes})
    .setIssuedAt().setExpirationTime("5m").setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
  const send=(jwt,headers={},path="",post=body)=>mf.dispatchFetch(url+path,{method:"POST",
    headers:{...json,"Cf-Access-Jwt-Assertion":jwt,...headers},body:post});
  async function client(email){
    const jwt=await token(email);
    const sdk=new Client({name:"workspace-test",version:"1.0.0"});
    const transport=new StreamableHTTPClientTransport(new URL(url),{
      fetch:async (input,options)=>{
        const req=new Request(input,options);
        const headers=Object.fromEntries(req.headers);
        headers["cf-access-jwt-assertion"]=jwt;
        const res=await mf.dispatchFetch(req.url,{method:req.method,headers,
          body:req.body?await req.text():undefined});
        return new globalThis.Response(res.body,{status:res.status,headers:Object.fromEntries(res.headers)});
      }
    });
    await sdk.connect(transport);
    t.after(()=>sdk.close());
    const call=(name,args={})=>sdk.callTool({name,arguments:args});
    const read=async (name,args)=>{
      const r=await call(name,args);
      assert.ok(!r.isError,JSON.stringify(r.content));
      assert.deepEqual(r.structuredContent,JSON.parse(r.content[0].text));
      return r.structuredContent;
    };
    return {sdk,call,read};
  }
  return {mf,token,send,client};
}

test("pilot rejects wrong identities, audiences, origins, paths and oversized bodies",async t=>{
  const {token,send}=await fixture(t);
  for(const jwt of ["","bad",await token(owner,{aud:["web"]}),await token(owner,{iss:"https://elsewhere.example"}),
    await token(owner,{type:"service"})])assert.equal((await send(jwt)).status,401);
  assert.equal((await send(await token(viewer))).status,403);
  const jwt=await token();
  assert.equal((await send(jwt,{Origin:"https://untrusted.example"})).status,403);
  assert.equal((await send(jwt,{},"?workspace=other")).status,404);
  assert.equal((await send(jwt,{},""," ".repeat(33000))).status,413);
  const res=await send(jwt,{"MCP-Protocol-Version":"2025-11-25"});
  assert.equal(res.status,200);
  assert.match(res.headers.get("Cache-Control"),/no-store/);
  assert.match(await res.text(),/workspace_context/);
});

test("official MCP client connects, discovers eight read tools and uses synthetic sign-in mapping",async t=>{
  const {client}=await fixture(t);
  const {sdk,read,call}=await client(owner);
  const {tools}=await sdk.listTools();
  assert.equal(tools.length,8);
  assert.ok(tools.every(t=>t.annotations.readOnlyHint&&!t.annotations.openWorldHint));
  assert.equal((await read("workspace_context")).synthetic,true);
  const first=await read("projects_list",{limit:1});
  assert.equal(first.nextOffset,1);
  const {id}=first.items[0];
  const second=(await read("projects_list",{offset:first.nextOffset})).items[0];
  assert.equal((await read("projects_read",{id:second.id})).views.team,false);
  assert.equal((await call("projects_tasks",{id:second.id})).isError,true);
  assert.equal((await read("projects_tasks",{id,status:"Blocked"})).total,1);
  assert.equal((await read("projects_team",{id,type:"agent"})).items[0].name,"Iris");
  assert.equal((await read("projects_report",{id})).total,3);
  assert.equal((await read("workspace_my_work",{id,kind:"direct"})).total,1);
  assert.equal((await read("workspace_my_work",{id,kind:"supervised"})).total,2);
  assert.equal((await read("projects_documents",{id,taskId:"t1"})).total,1);
  for(const args of [{id,email:viewer},{id,limit:999},{id:"other"}])
    assert.equal((await call("projects_tasks",args)).isError,true);
});

test("parallel SDK reads preserve both permitted and hidden views",async t=>{
  const {client}=await fixture(t);
  const {read}=await client(owner);
  const {items:[{id},other]}=await read("projects_list");
  const requests=[
    ["projects_read",{id}],["projects_read",{id:other.id}],["projects_team",{id}],
    ["projects_tasks",{id,status:"Blocked"}],["workspace_my_work",{id,kind:"direct"}],
    ["workspace_my_work",{id,kind:"supervised"}],["projects_report",{id}],["projects_documents",{id}]
  ];
  const expected=[];
  for(const args of requests)expected.push(await read(...args));
  assert.equal(expected[0].views.schedule,true);
  assert.equal(expected[1].views.schedule,false);
  for(let batch=0;batch<3;batch++){
    const results=await Promise.all(requests.map(args=>read(...args)));
    assert.deepEqual(results,expected);
  }
});

test("hosted D1 reads respect live membership, hidden views, unlinked users and recovery",async t=>{
  const {mf,client}=await fixture(t,"hosted");
  const db=await mf.getD1Database("DB");
  for(const file of ["schema","manager"]){
    const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const original=JSON.parse((await synthetic.list(0,1)).rows[0].document);
  original.connections={sources:"owner-private"};
  original.team[0].context="hidden-context";
  original.tasks[0].notes="not-returned";
  original.library.items[0].url="https://hidden.example/";
  for(const [slug,partition] of [["active","rudi-online"],["original","rudi"],["different","elsewhere"],["off","rudi-online"]]){
    await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,?,?,?)",
      slug,partition,"rev",JSON.stringify(original),Number(slug!=="off"));
    await run("INSERT INTO members VALUES(?,?,?,1)",slug,viewer,"viewer");
  }
  await run("INSERT INTO project_tab_access VALUES('active',?,NULL,?,1,'test','today')",viewer,'["tasks","library"]');
  const {read,call}=await client(viewer);
  const list=await read("projects_list");
  assert.equal(list.items.length,1);
  const {id}=list.items[0];
  const deny=async name=>assert.equal((await call(name,{id})).isError,true);
  await deny("projects_team");
  await deny("workspace_my_work");
  assert.equal((await read("projects_read",{id})).objective,undefined);
  const tasks=await read("projects_tasks",{id});
  assert.equal(tasks.items[0].assignee,undefined);
  assert.doesNotMatch(JSON.stringify([tasks,await read("projects_documents",{id}),list]),/hidden|not-returned|owner-private/);
  await run("UPDATE project_tab_access SET tabs=?", '["team","gantt"]');
  assert.equal((await read("workspace_my_work",{id})).linked,false);
  await run("INSERT INTO project_signin_links VALUES('active',?,'Sam','link')",viewer);
  assert.equal((await read("workspace_my_work",{id,kind:"supervised"})).total,2);
  assert.doesNotMatch(JSON.stringify(await read("projects_team",{id})),/hidden-context/);
  await deny("projects_documents");
  await run("UPDATE project_tab_access SET tabs='[]'");
  assert.deepEqual((await read("projects_list")).items,[]);
  await deny("projects_read");
  await run("UPDATE project_tab_access SET tabs='[\"overview\"]'");
  await run("UPDATE members SET enabled=0 WHERE email=?",viewer);
  await deny("projects_read");
  assert.deepEqual((await read("projects_list")).items,[]);
  const bucket=await mf.getR2Bucket("FILES");
  await bucket.put(holdKey,"hold");
  await assert.rejects(call("projects_list"));
});

async function ownerFixture(t){
  const setup=await fixture(t,"owner");
  const db=await setup.mf.getD1Database("DB");
  for(const file of ["schema","workspace","activity","manager"]){
    const sql=readFileSync(new URL("../"+file+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  return {...setup,db,...await setup.client(owner)};
}
const firstPlan={name:"Sample social",type:"campaign",month:"2027-01",requestId:"new-social-01",supervisor:"Sam"};
test("owner MCP creates one private initiative, edits tasks, checks versions and records safe receipts",async t=>{
  const {db,sdk,call,read,send,token}=await ownerFixture(t);
  assert.equal((await send(await token(viewer))).status,403);
  assert.equal((await send(await token(owner,{aud:["web"]}))).status,401);
  assert.equal((await send(await token(),{Origin:"https://untrusted.example"})).status,403);
  const {tools}=await sdk.listTools();
  assert.equal(tools.length,13);
  const writes=["initiatives_create","initiatives_update","teams_member_save","tasks_save"];
  assert.deepEqual(tools.filter(x=>!x.annotations.readOnlyHint).map(x=>x.name),writes);
  assert.deepEqual((await read("workspace_context")).writes,writes);
  assert.ok(tools.find(x=>x.name==="teams_inbox").annotations.readOnlyHint);
  assert.match(tools.find(x=>x.name==="tasks_save").description,/reassign/);
  assert.equal((await read("workspace_context")).synthetic,false);
  assert.equal((await read("initiatives_create",{...firstPlan,preview:true})).preview,true);
  assert.equal((await read("initiatives_list")).items.length,0);
  const first=await read("initiatives_create",firstPlan);
  const {id,revision}=first;
  assert.equal((await read("initiatives_create",firstPlan)).duplicate,true);
  assert.ok((await call("initiatives_create",{...firstPlan,name:"Different"})).isError);
  assert.equal((await read("initiatives_list")).items.length,1);
  const original=await read("initiatives_read",{id});
  assert.equal(original.revision,revision);
  assert.deepEqual(original.capabilities,["deliverables"]);
  assert.equal((await read("teams_list",{id})).items.find(m=>m.type==="agent").supervisor,"Sam");
  const patch={id,revision,objective:"Test",capabilities:["deliverables","outreach"],requestId:"change-objective"};
  const next=await read("initiatives_update",patch);
  assert.ok((await call("initiatives_update",{...patch,requestId:"conflicting-revision"})).isError);
  assert.ok((await call("initiatives_update",{...patch,revision:next.revision,member:"new"})).isError);
  assert.deepEqual((await read("initiatives_read",{id})).capabilities,patch.capabilities);
  const task={name:"Write post",start:"2027-01-02",assignee:"Sam",notes:"private-contents"};
  const input={id,revision:next.revision,requestId:"add-task-001",task};
  assert.ok((await call("tasks_save",{...input,task:{...task,assignee:"Unknown"}})).isError);
  const made=await read("tasks_save",input);
  assert.ok(made.taskId);
  const edit={id,revision:made.revision,requestId:"edit-task-001",task:{id:made.taskId,status:"Blocked"}};
  const saved=await read("tasks_save",edit);
  assert.equal((await read("tasks_save",input)).taskId,made.taskId);
  const rows=await read("tasks_list",{id,status:"Blocked"});
  assert.equal(rows.revision,saved.revision);
  assert.equal(rows.total,1);
  assert.doesNotMatch(JSON.stringify(rows),/private-contents/);
  assert.equal((await read("initiatives_report",{id})).counts.Blocked,1);
  assert.equal((await read("documents_list",{id})).total,0);
  assert.equal((await read("workspace_my_work",{id})).linked,false);
  const events=(await db.prepare("SELECT details FROM plan_activity").all()).results;
  assert.equal(events.length,4);
  assert.doesNotMatch(JSON.stringify(events),/private-contents/);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM members WHERE role='owner'").first()).n,1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM edits").first()).n,3);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM workspace_invites").first()).n,0);
});

test("owner MCP excludes client filings and revoked memberships even on replay, and honors recovery",async t=>{
  const {db,call,read,mf,send,token}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const deny=async()=>{
    assert.equal((await read("initiatives_list")).items.length,0);
    assert.ok((await call("initiatives_read",{id})).isError);
    assert.ok((await call("teams_inbox",{id,name:"Sam"})).isError);
    assert.ok((await call("teams_member_save",{id,revision,requestId:"test-member",member:{name:"Pat",type:"human"}})).isError);
    assert.ok((await call("initiatives_update",{id,revision,name:"Forbidden",requestId:"test-denied"})).isError);
    assert.ok((await call("initiatives_create",firstPlan)).isError);
  };
  await db.prepare("UPDATE members SET enabled=0").run();
  await deny();
  await db.prepare("UPDATE members SET role='viewer',enabled=1").run();
  await deny();
  await db.prepare("UPDATE members SET role='owner'").run();
  await db.prepare("INSERT INTO workspace_clients VALUES('fixture',?,'Test','test',1)").bind(owner).run();
  await db.prepare("INSERT INTO workspace_client_plans SELECT ?,slug,'fixture',1 FROM projects").bind(owner).run();
  await deny();
  await db.prepare("UPDATE workspace_client_plans SET client_id=NULL").run();
  await db.prepare("UPDATE projects SET client='rudi'").run();
  await deny();
  assert.equal((await db.prepare("SELECT revision FROM projects").first()).revision,revision);
  const bucket=await mf.getR2Bucket("FILES");
  await bucket.put(holdKey,crypto.randomUUID());
  assert.equal((await send(await token())).status,503);
});

test("owner MCP retains Library digests and unrelated fields, rejects failed receipts and stale concurrent writes",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",{...firstPlan,type:"operation"});
  assert.equal((await read("initiatives_read",{id})).type,"operation");
  const library={items:[{id:"demo",filename:"sample.txt",title:"Sample",digest:"a".repeat(64)}]};
  const stored=async()=>JSON.parse((await db.prepare("SELECT document FROM projects").first()).document);
  await db.prepare("UPDATE projects SET document=?").bind(JSON.stringify({...await stored(),library,future:"keep",connections:{sources:"secret-label"}})).run();
  const add={id,revision,requestId:"first-item",task:{name:"Verify",start:"2027-01-05"}};
  const races=await Promise.all([call("tasks_save",add),call("initiatives_update",{id,revision,requestId:"second-change",name:"Updated"})]);
  assert.equal(races.filter(r=>!r.isError).length,1);
  const current=await read("initiatives_read",{id});
  assert.doesNotMatch(JSON.stringify(current),/secret-label|digest|future/);
  const next=await read("tasks_save",{...add,revision:current.revision,requestId:"second-item"});
  assert.deepEqual((await stored()).library,library);
  assert.equal((await stored()).future,"keep");
  await db.prepare("CREATE TRIGGER abort_mcp BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test abort'); END").run();
  assert.ok((await call("initiatives_update",{id,revision:next.revision,requestId:"unlogged-change",objective:"Fail"})).isError);
  assert.equal((await read("initiatives_read",{id})).revision,next.revision);
});

test("owner Team edits protect sign-ins, private fields, hidden records and pending managers",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",{...firstPlan,supervisor:undefined});
  const stored=async()=>JSON.parse((await db.prepare("SELECT document FROM projects").first()).document);
  const original=await stored();
  const human={id,revision,requestId:"create-person",member:{name:"Pat",type:"human"}};
  const save="teams_member_save";
  assert.equal((await read(save,{...human,preview:true})).memberName,"Pat");
  assert.deepEqual(await stored(),original);
  const first=await read(save,human);
  assert.notEqual(first.revision,revision);
  assert.ok((await read(save,human)).duplicate);
  assert.ok((await call(save,{...human,requestId:"stale-patch"})).isError);
  assert.ok((await call(save,{...human,member:{name:"Other",type:"human"}})).isError);
  const before=await stored();
  const [manager,pat]=before.team;
  assert.deepEqual(manager,original.team[0]);
  pat.access={role:"owner",tabs:{team:"edit"}};
  pat.future="unpublished";
  manager.context=manager.permissions=manager.connectors="private-note";
  before.prospects=[{id:"hidden",name:"Protected",company:"Private",stage:"Qualified",owner:"Pat"}];
  await db.prepare("UPDATE projects SET document=?").bind(JSON.stringify(before)).run();
  await db.prepare("INSERT INTO project_signin_links SELECT slug,?,'Pat','existing' FROM projects").bind(owner).run();
  const patch={id,revision:first.revision,requestId:"change-person",previous:"Pat"};
  for(const member of [{name:"New"},{name:"Pat",type:"agent",supervisor:"Pat"},{name:"Pat",access:{}},
    {name:"Pat",skills:"test"},{name:"Pat",supervisor:"Pat"},{name:"Pat",email:owner},{name:"Pat"}])
    assert.ok((await call(save,{...patch,member})).isError);
  for(const member of [{name:"pat",type:"human"},{name:"A,B",type:"human"},{name:"No type"},
    {name:"AI",type:"agent"},{name:"AI",type:"agent",supervisor:manager.name},
    {name:"AI",type:"agent",supervisor:"Pat",permissions:"test"}])
    assert.ok((await call(save,{...patch,previous:undefined,member})).isError);
  const task={name:"Pending",start:"2027-01-01",assignee:manager.name};
  assert.ok((await call("tasks_save",{id,revision:first.revision,requestId:"no-agent",task})).isError);
  assert.deepEqual(await stored(),before);
  const updated=await read(save,{...patch,member:{name:"Pat",role:"Reviewer"}});
  pat.role="Reviewer";
  assert.deepEqual(await stored(),before);
  const managerEdit={id,revision:updated.revision,requestId:"set-manager",previous:manager.name,
    member:{name:manager.name,supervisor:"Pat",teamGroup:"Planning"}};
  await read(save,managerEdit);
  assert.equal((await stored()).team[0].context,"private-note");
  assert.equal((await db.prepare("SELECT link_id FROM project_signin_links").first()).link_id,"existing");
  const visible=[await read("teams_list",{id}),await read("teams_inbox",{id,name:manager.name}),
    (await db.prepare("SELECT details FROM plan_activity").all()).results];
  assert.doesNotMatch(JSON.stringify(visible),/private-note|unpublished|access|Protected|permissions|connectors/);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM members").first()).n,1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM workspace_invites").first()).n,0);
});

test("owner profile saves fail closed on dangling sign-ins and failed activity receipts",async t=>{
  const {db,read,call}=await ownerFixture(t);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const args={id,revision,requestId:"safe-profile",member:{name:"Pat",type:"human"}};
  await db.prepare("INSERT INTO project_signin_links SELECT slug,?,'Pat','dangling' FROM projects").bind(owner).run();
  assert.ok((await call("teams_member_save",args)).isError);
  assert.equal((await db.prepare("SELECT link_id FROM project_signin_links").first()).link_id,"dangling");
  await db.prepare("UPDATE project_signin_links SET member='Sam'").run();
  await db.prepare("CREATE TRIGGER reject_profile BEFORE INSERT ON plan_activity BEGIN SELECT RAISE(ABORT,'test abort'); END").run();
  assert.ok((await call("teams_member_save",args)).isError);
  const result=await read("teams_list",{id});
  assert.equal(result.revision,revision);
  assert.ok(!result.items.some(m=>m.name==="Pat"));
  assert.equal((await db.prepare("SELECT count(*) AS n FROM plan_activity").first()).n,1);
});

test("owner inbox follows shared assignments, reassignment, clearing and completion across clients",async t=>{
  const {db,read,call,client}=await ownerFixture(t);
  const other=await client(owner);
  const {id,revision}=await read("initiatives_create",firstPlan);
  const member={type:"agent",name:"Iris",supervisor:"Sam",skills:"Review"};
  const added=await read("teams_member_save",{id,revision,member,requestId:"create-agent"});
  const edited=await other.read("teams_member_save",{id,revision:added.revision,previous:"Iris",
    member:{name:"Iris",role:"Editor"},requestId:"edit-agent"});
  const inbox=(name,options)=>other.read("teams_inbox",{id,name,...options});
  assert.equal((await inbox("Iris")).member.skills,"Review");
  assert.equal((await inbox("Iris")).revision,edited.revision);
  for(const args of [{name:"iris"},{name:"Unknown"},{name:"Iris",limit:26},{name:"Iris",email:owner}])
    assert.ok((await call("teams_inbox",{id,...args})).isError);
  assert.equal((await inbox("Sam")).total,0);
  await db.prepare("INSERT INTO project_signin_links SELECT slug,?,'Sam','original' FROM projects").bind(owner).run();
  const draft={name:"Review",start:"2027-01-02",notes:"private-note"};
  const create={id,revision:edited.revision,requestId:"assign-human",task:{...draft,assignee:"Sam"}};
  for(const assignee of ["Sam, Sam","Sam,","Sam, unknown","iris"])
    assert.ok((await call("tasks_save",{...create,task:{...draft,assignee}})).isError);
  const first=await read("tasks_save",create);
  const taskId=first.taskId;
  assert.equal((await inbox("Sam")).items[0].id,taskId);
  const patch={id,revision:first.revision,requestId:"share-task",task:{id:taskId,assignee:"Sam, Iris"}};
  assert.equal((await read("tasks_save",{...patch,preview:true})).assignee,"Sam, Iris");
  assert.equal((await inbox("Iris")).total,0);
  const shared=await read("tasks_save",patch);
  assert.equal((await inbox("Iris")).items[0].id,taskId);
  assert.equal((await inbox("Sam")).items[0].id,taskId);
  const second=await read("tasks_save",{id,revision:shared.revision,requestId:"agent-task",task:{...draft,assignee:"Iris"}});
  const page=await inbox("Iris",{limit:1,offset:1});
  assert.equal(page.total,2);
  assert.equal(page.items[0].id,second.taskId);
  assert.doesNotMatch(JSON.stringify(page),/private-note/);
  const reassigned=await read("tasks_save",{id,revision:second.revision,requestId:"reassign-task",task:{id:taskId,assignee:"Iris"}});
  assert.equal((await inbox("Sam")).total,0);
  assert.equal((await read("workspace_my_work",{id,kind:"supervised"})).total,2);
  const cleared=await read("tasks_save",{id,revision:reassigned.revision,requestId:"clear-task",task:{id:taskId,assignee:""}});
  assert.equal((await inbox("Iris")).total,1);
  const done=await read("tasks_save",{id,revision:cleared.revision,requestId:"complete-task",task:{id:second.taskId,status:"Done"}});
  const final=await inbox("Iris");
  assert.equal(final.revision,done.revision);
  assert.equal(final.items[0].status,"Done");
  assert.equal((await read("tasks_save",patch)).appliedRevision,shared.revision);
  assert.equal((await inbox("Iris")).revision,done.revision);
});
