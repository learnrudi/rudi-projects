import {readFileSync} from "node:fs";
import {signature} from "../client-access.mjs";
import {reviewedSnapshot} from "../reviewed-release.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {portalFixture,owner,guest} from "../portal-fixture.mjs";
import {approveViewer} from "../portal-approvals.mjs";
import {portalTabs} from "../portal-profile.mjs";

async function fixture(t,options){
  const f=await portalFixture(options);
  t.after(f.dispose);
  return f;
}
const data=async res=>{
  assert.equal(res.status,200);
  const html=await res.text();
  assert.doesNotMatch(html,/PRIVATE|@example.org|Casey Taylor/);
  return JSON.parse(html.split('id="schedule-data">')[1].split("</script>")[0]);
};
const actual=page=>portalTabs.filter(key=>page.tabs[key]==="view");

test("owner approves a new viewer with selected tabs, verified email and no change to existing grants",async t=>{
  const {db,origin,editor,read,grant,view,shared,send,viewers,open,profile}=await fixture(t);
  const before=await read();
  assert.deepEqual(before.sharing,{viewerOnly:true,canEmail:true});
  assert.equal(before.viewers.length,10);
  assert.equal((await open()).status,403);
  const res=await grant({email:"  "+guest.toUpperCase()+"  "});
  assert.equal(res.status,200);
  const saved=await res.json();
  assert.equal(saved.delivery,"sent");
  assert.equal(saved.url,origin+shared);
  const now=await read();
  assert.equal(now.projectRevision,saved.revision);
  const row=now.viewers.find(v=>v.email===guest);
  assert.deepEqual(now.viewers.filter(v=>v.email!==guest),before.viewers);
  assert.equal(row.linkId,saved.linkId);
  assert.equal(row.member,"Casey Taylor");
  assert.deepEqual(row.tabs,["team"]);
  assert.equal(row.revision,1);
  assert.equal((await db.prepare("SELECT count(*) n FROM members").first()).n,1);
  const {document}=await db.prepare("SELECT document FROM projects").first();
  assert.equal(JSON.parse(document).team.at(-1).name,row.member);
  assert(!document.includes(guest));
  assert.equal((await db.prepare("SELECT count(*) n FROM portal_approvals").first()).n,1);
  for(const path of [shared,shared.slice(0,-1),shared+"index.html"]){
    const page=await data(await open(path));
    assert.deepEqual(actual(page),row.tabs);
    assert.equal(page.workspace.documents.length,0);
    assert.equal(page.workspace.team.length,10);
    assert.equal(page.rows.length,0);
  }
  const preview=await data(await send(editor+"/preview/"+row.id));
  assert.deepEqual(actual(preview),row.tabs);
  for(const key of Object.keys(profile.pdf))assert.equal((await open("/shared"+key)).status,403);
  for(const email of viewers){
    const page=await data(await send(view,email,undefined,"view"));
    assert.deepEqual(actual(page),before.viewers.find(r=>r.email===email).tabs);
  }
  assert.equal((await open(shared,"forwarded@example.org")).status,403);
  assert.equal((await open(shared,viewers[0])).status,403);
  assert.equal((await open(editor)).status,401);
  assert.equal((await open("/shared"+editor)).status,404);
  assert.equal((await open("/shared/another-project/")).status,404);
  assert.equal((await send(view,guest,undefined,"view")).status,403);
  assert.equal((await send(shared,guest,undefined,"view")).status,401);
  assert.equal((await open(view)).status,401);
});

test("silent grants, file URLs, subsequent permission changes and immediate denial on hide all",async t=>{
  const {grant,read,open,origin,shared,profile,send,access,editor}=await fixture(t,{mail:false});
  assert.deepEqual((await read()).sharing,{viewerOnly:true,canEmail:false});
  assert.equal((await grant()).status,503);
  assert.equal((await read()).viewers.length,10);
  const saved=await (await grant({sendInvite:false,tabs:["library"]})).json();
  assert.equal(saved.delivery,"skipped");
  assert.equal(saved.url,origin+shared);
  const page=await data(await open());
  assert.deepEqual(actual(page),["library"]);
  const docs=page.workspace.documents.map(d=>d.url);
  assert.deepEqual(docs,Object.keys(profile.pdf).map(key=>origin+"/shared"+key));
  for(const url of docs){
    const pdf=await open(new URL(url).pathname);
    assert.equal(pdf.status,200);
    await pdf.arrayBuffer();
  }
  const row=(await read()).viewers.find(v=>v.email===guest);
  const preview=await data(await send(editor+"/preview/"+row.id));
  assert(preview.workspace.documents.every(d=>d.url.startsWith(origin+"/projects/")));
  const input={...row,projectRevision:saved.revision,tabs:[]};
  assert.equal((await send(access,owner,input)).status,400);
  assert.equal((await send(access,owner,{...input,confirmHideAll:true})).status,200);
  assert.equal((await open()).status,403);
  assert.equal((await open(new URL(docs[0]).pathname)).status,403);
  assert.equal((await send(access,owner,{...input,revision:row.revision+1,tabs:["tasks"]})).status,200);
  assert.deepEqual(actual(await data(await open())),["tasks"]);
});

test("a second approval, a stale form or a failed transaction cannot leave a partial grant",async t=>{
  const {db,read,send,access,entry,viewers,grant,open}=await fixture(t);
  const before=await read();
  assert.equal((await send(access,guest,entry,"guest")).status,401);
  assert.equal((await send(access,viewers[0],entry,"owner")).status,403);
  assert.equal((await send(access,owner,entry,"owner","https://other.example")).status,403);
  assert.equal((await grant({email:owner})).status,403);
  for(const patch of [{accessRole:"contributor"},{accessRole:"owner"},{email:"bad address"},
    {sendInvite:1},{email:"a@example.org\nbcc:x@example.org"},{member:"Teammate 1"},
    {member:" "},{tabs:["private"]},{tabs:[]},{tabs:["team","team"]},{url:"https://other.example"}])
    assert.equal((await grant(patch)).status,400);
  assert.equal((await grant({projectRevision:"stale"})).status,409);
  assert.equal((await grant({email:viewers[0]})).status,409);
  assert.deepEqual(await read(),before);
  await db.prepare("CREATE TRIGGER refuse BEFORE INSERT ON portal_approvals BEGIN SELECT RAISE(ABORT,'test'); END").run();
  assert.equal((await grant()).status,503);
  assert.equal((await open()).status,403);
  assert.deepEqual(await read(),before);
  await db.prepare("DROP TRIGGER refuse").run();
  const attempts=await Promise.all([grant(),grant()]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const now=await read();
  assert.equal(now.viewers.length,11);
  assert.equal((await grant({projectRevision:now.projectRevision,member:"Other Person",tabs:["library"]})).status,409);
  assert.deepEqual(await read(),now);
});

test("mail is sent only after a successful save and delivery failure does not duplicate access",async t=>{
  const {db,profile,origin,shared,grant,entry,open,read}=await fixture(t);
  const calls=[];
  const env={DB:db,WORKSPACE_OWNER:owner,ACCESS_AUD:"owner",VIEW_AUD:"view",PORTAL_GUEST_AUD:"guest",
    INVITE_FROM:"projects@example.org",PROJECT_INVITES:{send:async msg=>{
      calls.push({msg,available:(await open()).status});return {messageId:"local"};
    }}};
  const config={...profile,origin},actor={email:owner,sub:"owner-id"};
  const record=await db.prepare("SELECT *,'owner' AS role FROM projects").first();
  const approve=patch=>approveViewer(env,actor,record,config,{...entry,...patch},portalTabs);
  assert.equal((await approve({email:"bad"})).status,400);
  assert.equal((await approve({})).data.delivery,"sent");
  assert.equal((await approve({})).status,409);
  assert.equal(calls.length,1);
  const [{msg,available}]=calls;
  assert.equal(available,200);
  assert.equal(msg.to,guest);
  assert.equal(msg.from,env.INVITE_FROM);
  assert.equal(msg.subject,"RUDI Workspace invitation · "+profile.review.title);
  assert.ok(msg.text.includes("view-only access to "+profile.review.title+" in RUDI Workspace."));
  assert.ok(msg.text.includes("Open the initiative\n"+origin+shared));
  assert.doesNotMatch(msg.text,/PRIVATE|\/projects\/|Casey Taylor|[?&]code=/);
  const next=await grant({email:"unavailable@example.org",member:"Another Guest",projectRevision:(await read()).projectRevision});
  assert.equal(next.status,200);
  assert.equal((await next.json()).delivery,"failed");
  assert.equal((await open(shared,"unavailable@example.org")).status,200);
  assert.equal((await read()).viewers.length,12);
});

test("disabled or reused guest audiences leave the original viewer route intact",async t=>{
  for(const audience of ["","view","owner"]){
    const {grant,read,open,send,view,viewers}=await fixture(t,{audience});
    assert.equal((await read()).sharing,undefined);
    assert.equal((await grant()).status,403);
    assert.equal((await open()).status,404);
    assert.equal((await send(view,viewers[0],undefined,"view")).status,200);
  }
});

test("an opted-in portal keeps the launch roster pinned and tracks only marked approvals separately",async t=>{
  const {db,client,slug,viewers,grant,read,open}=await fixture(t);
  const run=async sql=>(await db.prepare(sql).all()).results;
  const receipt={viewerRoster:signature([...viewers].sort()),viewerAud:"view",editorAud:"owner"};
  const entry={target:{client,slug},receipt,defaults:portalTabs};
  const snapshot=()=>reviewedSnapshot(run,entry,owner);
  const original=await snapshot();
  const initial=await read();
  assert.equal(original.viewers,10);
  const enabled={...entry,config:{bindings:[{name:"PORTAL_GUEST_AUD",type:"plain_text",text:"guest"}]}};
  const verify=()=>reviewedSnapshot(run,enabled,owner);
  assert.deepEqual(await verify(),original);
  assert.equal((await grant({sendInvite:false})).status,200);
  const after=await verify();
  assert.equal(after.viewers,11);
  assert.equal(after.configured,3);
  await assert.rejects(snapshot(),/sign-ins differ/);
  const migration=readFileSync(new URL("../portal.sql",import.meta.url),"utf8");
  for(const sql of migration.trim().split(/;\n\n/))await db.prepare(sql).run();
  assert.deepEqual(await verify(),after);
  assert.deepEqual((await read()).viewers.filter(row=>row.email!==guest),initial.viewers);
  assert.equal((await open()).status,200);
  await db.prepare("UPDATE viewer_access SET email='different@example.org' WHERE email=?").bind(viewers[0]).run();
  await assert.rejects(verify(),/sign-ins differ/);
  await db.prepare("UPDATE viewer_access SET email=? WHERE email='different@example.org'").bind(viewers[0]).run();
  await db.prepare("DELETE FROM portal_approvals").run();
  assert.equal((await open()).status,403);
  await assert.rejects(verify(),/sign-ins differ/);
});
