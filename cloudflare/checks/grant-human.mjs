import test from "node:test";
import assert from "node:assert/strict";
import {grantHuman} from "../grant-human.mjs";
import {fixture,owner,origin,host,listed} from "../workspace-fixture.mjs";
import {examplePlans} from "../../scripts/examples.mjs";
import {sendProjectEmail} from "../project-email.mjs";

const guest="test+client@client.example";
async function setup(t,options={}){
  const {db,send,dispose}=await fixture(undefined,{shared:"guests",mail:true,...options});
  t.after(dispose);
  const api=(action,data={})=>send("/workspace/api",owner,{action,...data});
  const plan=examplePlans().find(p=>p.type==="project");
  const {slug}=await (await api("save",{plan})).json();
  const path="/workspace/plans/"+slug;
  const read=()=>send(path+"/permissions").then(r=>r.json());
  const before=await read();
  const entry={action:"grantHuman",email:"  "+guest.toUpperCase()+" ",role:"Customer",member:"New Contact",
    projectRevision:before.projectRevision,accessRole:"viewer",tabs:["overview"],sendInvite:true};
  const grant=(patch={},actor=owner)=>send(path+"/permissions",actor,{...entry,...patch});
  const open=(email=guest,target=slug)=>send("/shared/plans/"+target,email,undefined,origin,"guests");
  const members=async()=> (await (await api("members",{slug})).json()).members;
  return {slug,api,path,db,send,plan,grant,read,open,members,before,entry};
}

async function snapshot(res){
  assert.equal(res.status,200);
  return JSON.parse((await res.text()).split('id="baseline">')[1].split("</script>")[0]).plan;
}

test("direct viewer gets only Overview, immediate access, a private email and normal revocation",async t=>{
  const {slug,api,path,grant,open,read,before,send,plan,members}=await setup(t);
  assert.equal(before.sharing.canEmail,true);
  const res=await grant();
  assert.equal(res.status,200);
  const saved=await res.json();
  assert.equal(saved.delivery,"sent");
  assert.equal(saved.url,origin+"/shared/plans/"+slug);
  assert.equal(saved.code,undefined);
  const {viewers:[row],projectRevision}=await read();
  assert.equal(row.email,guest);
  assert.equal(row.linkId,saved.linkId);
  assert.equal(row.member,"New Contact");
  assert.equal(row.role,"viewer");
  assert.equal(row.pending,0);
  assert.equal(row.revision,1);
  assert.equal(projectRevision,saved.revision);
  const visible=await snapshot(await open());
  assert.deepEqual(visible.tasks,[]);
  assert.equal(visible.library,undefined);
  assert.deepEqual(visible.team,[]);
  assert.equal(visible.objective,plan.objective);
  assert.equal((await open("someone@else.example")).status,403);
  assert.equal((await send(path,guest)).status,403);
  const other=await (await api("save",{plan:{...plan,name:"Other client"}})).json();
  assert.equal((await open(guest,other.slug)).status,403);
  const full=await snapshot(await send(path));
  assert.deepEqual(full.team.pop(),{type:"human",name:"New Contact",role:"Customer"});
  assert.deepEqual(full,listed(plan));
  assert.ok(!JSON.stringify(full).includes(guest));
  const [{code,state}]=await members();
  assert.equal(state,"accepted");
  assert.equal((await api("emailLink",{slug,email:guest,code:"wrong"})).status,403);
  assert.equal((await (await api("emailLink",{slug,email:guest,code})).json()).delivery,"sent");
  assert.equal((await api("revoke",{slug,email:guest,code})).status,200);
  assert.equal((await open()).status,403);
  assert.equal((await api("emailLink",{slug,email:guest,code})).status,403);
  assert.equal((await grant({member:"Another Contact",projectRevision})).status,409);
});

test("silent contributor gets a permanent workspace link without a sender or any acceptance",async t=>{
  const {slug,grant,read,send,path,api,members}=await setup(t,{mail:false});
  const email="staff@example.org";
  assert.equal((await read()).sharing.canEmail,false);
  assert.equal((await grant({email})).status,503);
  assert.deepEqual(await members(),[]);
  const saved=await (await grant({email,sendInvite:false,accessRole:"contributor",tabs:["tasks"]})).json();
  assert.equal(saved.delivery,"skipped");
  assert.equal(saved.url,"https://workspace.learnrudi.com"+path);
  assert.ok((await snapshot(await send(path,email))).tasks.length);
  const [row]=await members();
  assert.equal(row.role,"contributor");
  assert.equal((await api("revoke",{slug,email,code:row.code})).status,200);
  assert.equal((await send(path,email)).status,403);
});

test("delivery failure leaves the authorized access in place and prevents duplicate saves",async t=>{
  const {grant,read,open}=await setup(t,{mail:["allowed@example.org"]});
  const saved=await (await grant()).json();
  assert.equal(saved.delivery,"failed");
  assert.equal((await open()).status,200);
  assert.equal((await grant()).status,409);
  assert.equal((await read()).viewers.length,1);
});

test("rejected, pending, concurrent and malformed grants leave no partial access",async t=>{
  const {slug,grant,read,before,api,db,send,path,plan}=await setup(t);
  assert.equal((await grant({},guest)).status,403);
  assert.equal((await grant({email:owner})).status,403);
  for(const patch of [{email:"a,b@client.example"},{email:"a@b..example"},{sendInvite:1},{accessRole:"owner"},
    {tabs:[]},{tabs:["secret"]},{tabs:["team","team"]},{member:"alex rivera"},{role:null},{url:"https://elsewhere.example"}])
    assert.equal((await grant(patch)).status,400);
  assert.equal((await grant({projectRevision:"stale"})).status,409);
  assert.deepEqual(await read(),before);
  await api("invite",{slug,email:guest,role:"viewer"});
  const pending=await read();
  assert.equal((await grant()).status,409);
  assert.deepEqual(await read(),pending);
  await db.prepare("CREATE TRIGGER fail_access BEFORE INSERT ON members BEGIN SELECT RAISE(ABORT,'test'); END").run();
  assert.equal((await grant({email:"other@client.example"})).status,503);
  assert.deepEqual(await read(),pending);
  assert.deepEqual(await snapshot(await send(path)),listed(plan));
  assert.equal((await db.prepare("SELECT count(*) AS n FROM project_signin_links").first()).n,0);
});

test("without separate guest authentication the direct grant is unavailable",async t=>{
  const {grant,before,read}=await setup(t,{shared:""});
  assert.equal(before.sharing,null);
  assert.equal((await grant()).status,403);
  assert.deepEqual(await read(),before);
});

test("only a committed, checked grant sends the canonical link to the selected address",async t=>{
  const {slug,db,before,entry,plan,members,api,open}=await setup(t);
  const actor={sub:"owner",email:owner};
  const messages=[];
  const env={CLIENT:"rudi-online",HOST:host,DB:db,WORKSPACE_DOMAIN:"example.org",WORKSPACE_OWNER:owner,
    directAccess:true,INVITE_FROM:"projects@example.org",PROJECT_INVITES:{
      async send(message){
        messages.push({message,active:(await open(message.to)).status});
        return {messageId:"receipt"};
      }
    }};
  const current=()=>db.prepare("SELECT slug,revision,document,'owner' AS role FROM projects WHERE slug=?").bind(slug).first();
  const grant=(project,patch={})=>grantHuman(env,actor,project,before.allowed,{...entry,projectRevision:project.revision,...patch});
  const initial=await current();
  const saved=await grant(initial);
  assert.equal(saved.data.delivery,"sent");
  assert.equal(messages.length,1);
  const [{active,message}]=messages;
  assert.equal(active,200);
  assert.equal(message.to,guest);
  assert.equal(message.from,env.INVITE_FROM);
  assert.ok(message.text.includes(plan.name));
  assert.ok(message.text.includes("Open the initiative"));
  assert.ok(message.text.includes(origin+"/shared/plans/"+slug));
  assert.ok(message.text.includes("one-time code"));
  const [{code}]=await members();
  assert.ok(!message.text.includes(code)&&!message.text.includes("/join/"));
  assert.equal((await grant(initial)).status,409);
  const next=await current();
  assert.equal((await grant(next,{member:"New Person"})).status,409);
  assert.equal((await grant(next,{member:"Silent Contact",email:"silent@client.example",sendInvite:false})).data.delivery,"skipped");
  assert.equal((await open("silent@client.example")).status,200);
  assert.equal(messages.length,1);
  await db.prepare("UPDATE project_tab_access SET tabs='[]' WHERE email=? AND project=?").bind(guest,slug).run();
  assert.equal((await api("emailLink",{slug,email:guest,code})).status,403);
});

test("the server sender is fixed and mail errors and missing receipts fail safely",async()=>{
  const calls=[];
  const env={INVITE_FROM:"projects@example.org",PROJECT_INVITES:{async send(message){calls.push(message);return {messageId:"one"}}}};
  const data={to:guest,text:"Sample",subject:"Project"};
  assert.equal(await sendProjectEmail(env,{...data,from:"other@example.org"}),"sent");
  assert.deepEqual(calls,[{...data,from:env.INVITE_FROM}]);
  assert.equal(await sendProjectEmail(env,{...data,to:"a@a.org,b@b.org"}),"failed");
  assert.equal(await sendProjectEmail(env,{...data,subject:"Hello\nCc: someone"}),"failed");
  assert.equal(calls.length,1);
  env.PROJECT_INVITES.send=async()=>({});
  assert.equal(await sendProjectEmail(env,data),"failed");
});
