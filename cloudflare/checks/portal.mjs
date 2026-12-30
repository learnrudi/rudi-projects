import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {insertPrivateProject,privateInput} from "../portal-project.mjs";
import {signature} from "../client-access.mjs";
import {reviewedSnapshot} from "../reviewed-release.mjs";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Miniflare,convertV4MiniflareOptions,Response} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {createPlan,encodePlan} from "../../src/plan.mjs";
import {holdKey,readyKey} from "../recovery-gate.mjs";
import {reviewedData} from "../portal-view.mjs";
import {portalBundle} from "../portal-bundle.mjs";
import {portalTabs,viewerAreas,profileKey,themeCSS} from "../portal-profile.mjs";
import {prepare} from "../request.mjs";
import {checksum,decompose,storeFiles} from "../storage.mjs";

const owner="owner@example.org",reader="reader@example.org";
const input={action:"portal",owner,ownerName:"Owner",client:"Example Studio",project:"Client review",
  month:"2026-12",members:[{email:reader,role:"viewer"}],accent:"#2451cc",header:"#213650"};
function example(){
  const plan=createPlan("Draft","2026-12");
  const task={id:"item",kind:"work",status:"Planned",start:"2026-12-01",end:"2026-12-10",needs:[],
    notes:"PRIVATE notes",name:"Shared work",group:"Phase one",lead:"PRIVATE lead",assignee:""};
  plan.tasks=[task,{...task,id:"other",name:"PRIVATE new work"}];
  plan.team=[{type:"human",name:"Alice",role:"Director"},{type:"human",name:"PRIVATE colleague",role:"Admin"}];
  plan.library={folders:[],items:[{id:"guide",title:"Guide",filename:"guide.pdf",data:btoa("%PDF-1.4 test")},
    {id:"secret",title:"PRIVATE file",filename:"other.pdf",data:btoa("%PDF-1.4 internal")}]};
  return {brief:"Shared introduction",snapshot:encodePlan(plan,"draft"),tasks:["item"],people:["Alice"],files:["guide"]};
}

test("Calendar receives approved meeting titles and dates only, independently of the brief",()=>{
  const tasks=[{id:"approved",start:"2027-02-12",kind:"meeting",name:"PRIVATE renamed",notes:"PRIVATE"},
    {id:"other",start:"2027-02-13",kind:"meeting",name:"PRIVATE new work"}];
  const config={review:{title:"Sample",first:"2027-01-01",last:"2027-01-31",objective:"PRIVATE brief",
    groups:[],rows:[],workspace:{documents:[]},tabs:Object.fromEntries(portalTabs.map(k=>[k,"view"]))},
    meetings:[{id:"approved",title:"Kickoff"}]};
  const view=key=>reviewedData(config,{document:JSON.stringify({tasks})},false,[key]);
  const calendar=view("calendar");
  assert.deepEqual(calendar.calendarEvents,[{date:"2027-02-12",title:"Kickoff"}]);
  assert.equal(calendar.last,"2027-02-28");
  assert.doesNotMatch(JSON.stringify(calendar),/PRIVATE|approved/);
  assert.doesNotMatch(JSON.stringify(view("board")),/Kickoff|PRIVATE|2027-02-12/);
});

test("portal intake rejects unverified viewers, projects, content and styles",()=>{
  const portal=example();
  for(const change of [{members:[]},{owner:reader},{members:[{email:reader,role:"contributor"}]},
    {project:"Projects"},{portal:{...portal,files:["unknown"]}},{portal:{...portal,tabs:["hidden"]}},
    {portal:{...portal,people:["Unknown"]}},{portal:{...portal,tasks:["bad"]}}])
    assert.throws(()=>prepare({...input,portal,...change},owner));
  assert.throws(()=>themeCSS({ink:"url(unsafe)"}));
  const {profile}=prepare({...input,portal},owner);
  assert.doesNotMatch(JSON.stringify(profile),/PRIVATE|@example/);
  assert.equal(profile.review.workspace.branding.accent,input.accent);
});

test("shared portal authenticates both audiences, previews all masks and gates raw PDFs",async t=>{
  const {plan,profile,target:{slug,host,client}}=prepare({...input,portal:example()},owner);
  const script=await portalBundle();
  assert.ok(!script.includes(host)&&!script.includes("Shared introduction"));
  const bytes=new TextEncoder().encode(JSON.stringify(profile));
  const digest=await checksum(bytes);
  const origin="https://"+host,issuer="https://test.cloudflareaccess.com";
  const {privateKey,publicKey}=await generateKeyPair("RS256");
  const jwk={...await exportJWK(publicKey),kid:"test",alg:"RS256",use:"sig"};
  const sign=(email,aud)=>new SignJWT({type:"app",sub:"test",email,iss:issuer,aud:[aud],exp:Math.floor(Date.now()/1000)+600})
    .setIssuedAt().setProtectedHeader({alg:"RS256",kid:"test"}).sign(privateKey);
  const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script,compatibilityDate:"2026-08-01",
    d1Databases:["DB"],r2Buckets:["FILES"],
    bindings:{PORTAL_DIGEST:digest,ACCESS_ISSUER:issuer,ACCESS_AUD:"owner",VIEW_AUD:"view",WORKSPACE_OWNER:owner},
    outboundService(req){
      assert.equal(req.url,issuer+"/cdn-cgi/access/certs");
      return Response.json({keys:[jwk]});
    }
  }));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database("DB"),files=await mf.getR2Bucket("FILES");
  const a=await sign(owner,"owner"),b=await sign(reader,"view");
  const view="/"+slug+"/",editor="/projects/"+slug,pdf=Object.keys(profile.pdf)[0];
  const send=(path,token,body)=>mf.dispatchFetch(origin+path,{method:body?"POST":"GET",headers:{
    "Cf-Access-Jwt-Assertion":token,Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
  await files.put(profileKey(digest),"changed");
  const failure=await send(view,b);
  assert.equal(failure.status,503);
  const ref=failure.headers.get("X-Workspace-Reference");
  assert.match(ref,/^[a-f0-9]{32}$/);
  assert.ok((await failure.text()).includes(ref));
  await files.put(profileKey(digest),bytes);
  for(const name of ["schema","activity","manager","portal"]){
    const sql=readFileSync(new URL("../"+name+".sql",import.meta.url),"utf8");
    for(const statement of sql.trim().split(/;\n\n/))await db.prepare(statement).run();
  }
  const initial=await decompose(plan,slug);
  await storeFiles(files,initial.files);
  await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'v1',?,1)").bind(slug,client,initial.document).run();
  await db.prepare("INSERT INTO members VALUES(?,?,'owner',1)").bind(slug,owner).run();
  await db.prepare("INSERT INTO viewer_access(project,email) VALUES(?,?)").bind(slug,reader).run();
  const engine=(path,token)=>mf.dispatchFetch(origin+path,{headers:{
    "Cf-Access-Jwt-Assertion":token,Accept:"application/vnd.rudi.pdf-engine"}});
  assert.equal((await engine(editor,b)).status,401);
  assert.equal((await engine(view,await sign("unknown@example.org","view"))).status,403);
  for(const [path,token] of [[editor,a],[view,b],[editor+"/preview",a]]){
    const result=await engine(path,token);
    assert.equal(result.headers.get("content-type"),"application/vnd.rudi.pdf-engine");
    assert.ok(await result.text()===readFileSync(new URL("../../assets/pdfjs.gz",import.meta.url),"base64"));
  }
  assert.equal((await send(editor,b)).status,401);
  assert.equal((await send(view,a)).status,401);
  assert.equal((await send(editor,await sign(reader,"owner"))).status,403);
  assert.equal((await send(view,await sign("unknown@example.org","view"))).status,403);
  assert.equal((await send(view+"library/secret.pdf",b)).status,404);
  assert.equal((await send("/projects"+pdf,b)).status,401);
  assert.equal((await send("/projects"+pdf,a)).status,200);
  assert.match(await (await send(editor,a)).text(),/PRIVATE new work/);
  const recovery=crypto.randomUUID();
  await files.put(holdKey,recovery);
  for(const [path,token] of [[editor,a],[view,b],["/projects"+pdf,a]]){
    assert.equal((await send(path,token)).status,503);
  }
  await files.put(readyKey,recovery);
  assert.equal((await send(editor,a)).status,200);
  const second="/projects/second";
  const secondPlan=createPlan("PRIVATE second","2027-01");
  const insert=async (key,partition,enabled)=>{
    await db.prepare("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'v2',?,1)")
      .bind(key,partition,JSON.stringify(secondPlan)).run();
    await db.prepare("INSERT INTO members VALUES(?,?,'owner',?)").bind(key,owner,enabled).run();
  };
  await insert("second",client,1);
  await insert("disabled",client,0);
  await insert("unrelated","other",1);
  const open=await (await send(second,a)).text();
  assert.match(open,/<body [^>]*data-permissions="owner-only"/);
  assert.match(open,/PRIVATE second/);
  assert.doesNotMatch(open,/PRIVATE new work/);
  const choices=JSON.parse(open.split('id="portalProjects">')[1].split("</script>")[0]);
  assert.deepEqual(choices.projects.map(row=>row.slug),[slug,"second"]);
  for(const path of [second,second+"/activity","/projects/task-manager/2"]){
    assert.equal((await send(path,b)).status,401);
    assert.equal((await send(path,await sign(reader,"owner"))).status,403);
    assert.equal((await send(path,a)).status,200);
  }
  for(const path of ["/second/","/second",second+"/preview",second+"/permissions",second+"/library/test.pdf"]){
    assert.equal((await send(path,a)).status,404);
    assert.equal((await send(path,b)).status,404);
  }
  for(const path of ["/projects/disabled","/projects/unrelated","/projects/task-manager/3","/projects/task-manager/4"])
    assert.equal((await send(path,a)).status,403);
  assert.equal((await send(second,a,{revision:"v1",plan:secondPlan})).status,409);
  assert.equal((await send(second,a,{revision:"v2",plan:secondPlan})).status,200);
  assert.equal((await db.prepare("SELECT revision FROM projects WHERE slug=?").bind(slug).first()).revision,"v1");
  assert.doesNotMatch(await (await send(editor+"/preview",a)).text(),/PRIVATE second/);
  assert.match(await (await send(editor,a)).text(),/PRIVATE second/);
  const parse=html=>JSON.parse(html.split('id="schedule-data">')[1].split("</script>")[0]);
  const access=editor+"/permissions";
  const {viewers}=await (await send(access,a)).json();
  assert.deepEqual(viewers[0].tabs,portalTabs);
  const limit=2**viewerAreas.length;
  for(let mask=0;mask<limit;mask++){
    const tabs=viewerAreas.filter((_,i)=>mask&(1<<i));
    const input={id:1,member:null,email:reader,revision:mask+1,projectRevision:"v1",linkId:null,tabs,confirmHideAll:true};
    assert.equal((await send(access,a,input)).status,200);
    assert.equal((await send(access,a,input)).status,409);
    const response=await send(view,b);
    assert.equal(response.status,mask?200:403);
    // Consume this response before the PDF and preview requests reuse the test transport.
    const html=await response.text();
    const file=await send(pdf,b);
    assert.equal(file.status,mask&16?200:403);
    await file.arrayBuffer();
    const preview=await (await send(editor+"/preview/1",a)).text();
    if(!mask){assert.match(preview,/All tabs hidden/);continue}
    assert.doesNotMatch(html,/PRIVATE|reader@example/);
    const data=parse(html);
    assert.deepEqual([...portalTabs.filter(key=>data.tabs[key]==="view"),...data.layouts],tabs);
    assert.deepEqual(parse(preview).layouts,data.layouts);
    assert.deepEqual(parse(preview).tabs,data.tabs);
    assert.equal(data.rows.length,tabs.some(key=>["gantt","tasks","board","calendar"].includes(key))?1:0);
    assert.equal(data.workspace.team.length,mask&2?1:0);
    assert.equal(data.workspace.documents.length,mask&16?1:0);
    assert.equal(data.objective,mask&1?"Shared introduction":"");
  }
  // New profiles never enter the approved public snapshot or enroll a sign-in.
  const body={action:"add",member:"PRIVATE teammate",role:"Partner",accessRole:"viewer",email:reader,
    id:1,revision:limit+1,projectRevision:"v1",tabs:["team"]};
  const apply=patch=>send(access,a,{...body,...patch});
  assert.equal((await send(access,b,body)).status,401);
  assert.equal((await apply({revision:32})).status,409);
  assert.equal((await apply({email:"unknown@example.org"})).status,409);
  assert.equal((await apply({tabs:["analytics"]})).status,400);
  assert.equal((await apply({tabs:[]})).status,400);
  const saved=await apply({});
  assert.equal(saved.status,200);
  const {revision,linkId}=await saved.json();
  const updated=await (await send(access,a)).json();
  assert.equal(updated.projectRevision,revision);
  assert.equal(updated.viewers[0].linkId,linkId);
  assert.equal(updated.viewers[0].member,body.member);
  assert.deepEqual(updated.viewers[0].tabs,["team"]);
  assert.equal((await apply({projectRevision:revision,revision:limit+2,member:"Duplicate"})).status,409);
  const html=await (await send(view,b)).text();
  assert.doesNotMatch(html,/PRIVATE|reader@example/);
  assert.deepEqual(portalTabs.filter(key=>parse(html).tabs[key]==="view"),["team"]);
  assert.equal((await send(pdf,b)).status,403);
  assert.match(await (await send(editor,a)).text(),/PRIVATE teammate/);
  const secondViewer="second@example.org";
  await db.prepare("INSERT INTO viewer_access(project,email) VALUES(?,?)").bind(slug,secondViewer).run();
  const original=await db.prepare("SELECT * FROM viewer_access ORDER BY id").all();
  assert.equal((await apply({projectRevision:revision,id:2,email:secondViewer,revision:1,member:"Another person",tabs:null})).status,200);
  assert.deepEqual((await db.prepare("SELECT * FROM viewer_access ORDER BY id").all()).results,original.results);
  assert.deepEqual((await (await send(access,a)).json()).viewers[0],updated.viewers[0]);
  await db.prepare("UPDATE members SET enabled=0").run();
  assert.equal((await send(access,a)).status,403);
});

test("import once into a reviewed portal, preserve the original, and reject a conflicting replay",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for(const name of ["schema","activity","manager","portal"])
    db.exec(readFileSync(new URL("../"+name+".sql",import.meta.url),"utf8"));
  const run=async(sql,params=[])=>db.prepare(sql).all(...params);
  const client="example",slug="training",reviewed="reviewed",host="example.learnrudi.com";
  const target={client,host,slug:reviewed,worker:"example",bucket:"files"};
  const snapshot=encodePlan(createPlan("Training","2027-01"),slug);
  const request={client,slug,reviewed,host,snapshot};
  for(const patch of [{host:"other.example"},{client:"other"},{slug:reviewed},{reviewed:"other"},
    {snapshot:encodePlan(createPlan("Role","2027-01","role"),slug)}])
    assert.throws(()=>privateInput({...request,...patch},{target}));
  const plan=privateInput(request,{target});
  const {document}=await decompose(plan,slug);
  const api=async(path,options)=>{
    if(path==="/workers/scripts/example/deployments?per_page=100")
      return {deployments:[{versions:[{version_id:"current",percentage:100}]}]};
    assert.equal(path,"/d1/database/test/query");
    return [{success:true,results:await run(options.body.sql,options.body.params)}];
  };
  await run("INSERT INTO projects(slug,client,revision,document,active) VALUES(?,?,'original','{}',1)",[reviewed,client]);
  await run("INSERT INTO members VALUES(?,?,'owner',1)",[reviewed,owner]);
  await run("INSERT INTO viewer_access(project,email) VALUES(?,?)",[reviewed,reader]);
  const receipt={db:"test",viewerRoster:signature([reader])};
  let saved={resources:receipt};
  const store={read:()=>structuredClone(saved),write:value=>{saved=structuredClone(value)}};
  const operator={api,email:owner};
  const entry={target,operator,receipt,previous:"current",defaults:portalTabs};
  entry.before=await reviewedSnapshot(run,entry,owner);
  const args={operator,store,entry,plan,slug,document,run};
  const row=await insertPrivateProject(args);
  assert.equal(row.active,1);
  assert.equal(row.creation,1);
  assert.equal(row.id,2);
  assert.deepEqual(saved.resources.privateProjects,[slug]);
  entry.receipt=saved.resources;
  assert.equal((await reviewedSnapshot(run,entry,owner)).reviewed,entry.before.reviewed);
  await assert.rejects(insertPrivateProject(args),/unfinished launches/);
  assert.equal((await run("SELECT * FROM plan_activity")).length,1);
  assert.equal((await run("SELECT * FROM members WHERE project=?",[slug])).length,1);
});
