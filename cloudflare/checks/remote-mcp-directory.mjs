import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runDirectory,directoryCommand} from "../../src/owner-directory.mjs";
import {identityFixture} from "../identity-fixture.mjs";

const organization="rudi";
const schema=readFileSync(new URL("../directory.sql",import.meta.url),"utf8").trim().split(/;\n\n/);
const create=(name,supervisor)=>({name,supervisor,organization,type:"project",month:"2027-01",requestId:crypto.randomUUID()});

test("owner directory reuses verified IDs without copying other roles, grants or agent data",async t=>{
  const {db,client,route,send,token}=await identityFixture(t);
  for(const statement of schema)await db.prepare(statement).run();
  const {read,call}=await client();
  const a=await read("initiatives_create",create("First","Robin"));
  const b=await read("initiatives_create",create("Second","Morgan"));
  const lookup=()=>directoryCommand("list",{},read);
  const roster=await lookup();
  assert.equal(roster.total,4);
  const assertion=await token();
  const env=process.env.RUDI_WORKSPACE_OWNER_TOKEN;
  process.env.RUDI_WORKSPACE_OWNER_TOKEN="fixture";
  const http=t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(url,"https://workspace-mcp.learnrudi.com/mcp");
    assert.equal(init.redirect,"error");
    assert.equal(init.headers.Authorization,"Bearer fixture");
    return send(assertion,{},"",init.body);
  });
  try{
    const page=await runDirectory(["list",JSON.stringify({limit:2}),"--owner"]);
    assert.equal(page.items.length,2);
    assert.equal(page.nextOffset,2);
    assert.equal(page.total,4);
  }finally{
    http.mock.restore();
    if(env===undefined)delete process.env.RUDI_WORKSPACE_OWNER_TOKEN;
    else process.env.RUDI_WORKSPACE_OWNER_TOKEN=env;
  }
  assert.equal(roster.items.filter(p=>p.name==="Project Manager").length,2);
  assert.ok((await call("directory_list",{organization:route.id})).isError);
  assert.ok((await call("directory_list",{})).isError);
  assert.ok((await call("directory_list",{organization,limit:26})).isError);
  const robin=roster.items.find(p=>p.name==="Robin");
  const add={organization,id:b.id,revision:b.revision,profileId:robin.id,
    member:{name:"Robin",type:"human",role:"Reviewer"},requestId:crypto.randomUUID()};
  for(const bad of [{profileId:crypto.randomUUID()},{organization:route.id},{previous:"Morgan"},
    {member:{name:"Other",type:"human"}},{member:{name:"Robin",type:"agent",supervisor:"Morgan"}}]){
    assert.ok((await call("teams_member_save",{...add,...bad})).isError);
  }
  assert.equal((await read("teams_member_save",{...add,preview:true})).preview,true);
  assert.equal((await lookup()).items.find(p=>p.id===robin.id).memberships.length,1);
  const {organization:scope,...assignment}=add;
  assert.equal(scope,organization);
  const saved=await directoryCommand("assign",assignment,read);
  assert.equal((await read("teams_member_save",add)).duplicate,true);
  assert.ok((await call("teams_member_save",{...add,revision:saved.revision,requestId:crypto.randomUUID()})).isError);
  const updated=await lookup();
  assert.equal(updated.total,4);
  assert.deepEqual(updated.items.find(p=>p.id===robin.id).memberships.map(m=>m.role).sort(),["Accountable owner","Reviewer"]);
  assert.equal(await db.prepare("SELECT count(*) n FROM workforce_profiles").first("n"),4);
  assert.equal(await db.prepare("SELECT count(*) n FROM project_signin_links").first("n"),0);
  const ai={name:"Analyst",type:"agent",role:"Reports",skills:"restricted",supervisor:"Robin"};
  await read("teams_member_save",{id:a.id,revision:a.revision,member:ai,requestId:crypto.randomUUID(),organization});
  const analyst=(await lookup()).items.find(p=>p.name==="Analyst");
  assert.ok(!JSON.stringify(analyst).includes("restricted"));
  const byRole=await read("directory_list",{organization,query:"reports"});
  assert.deepEqual(byRole.items.map(p=>p.id),[analyst.id]);
  assert.equal((await read("directory_list",{organization,query:"restricted"})).total,0);
  const reuse={...add,revision:saved.revision,profileId:analyst.id,member:{name:"Analyst",type:"agent"},requestId:crypto.randomUUID()};
  assert.ok((await call("teams_member_save",reuse)).isError);
  reuse.member.supervisor="Morgan";
  await read("teams_member_save",reuse);
  const member=(await read("teams_list",{organization,id:b.id})).items.find(m=>m.name==="Analyst");
  assert.equal(member.supervisor,"Morgan");
  assert.ok(!member.skills);
  assert.equal((await lookup()).items.find(p=>p.id===analyst.id).memberships.length,2);
  await db.prepare("UPDATE members SET enabled=0 WHERE project=(SELECT project FROM plan_ids WHERE plan_uuid=?)").bind(a.id).run();
  assert.equal((await lookup()).items.find(p=>p.id===analyst.id).memberships.length,1);
  await db.prepare("UPDATE projects SET document=json_remove(document,'$.team[3]') WHERE slug=(SELECT project FROM plan_ids WHERE plan_uuid=?)").bind(b.id).run();
  assert.ok(!(await lookup()).items.some(p=>p.id===analyst.id));
});
