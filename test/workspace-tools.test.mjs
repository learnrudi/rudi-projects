import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {workspace} from "../src/workspace.mjs";
import {execute,tools} from "../src/mcp.mjs";

const manifest=JSON.parse(readFileSync(new URL("../manifest.json",import.meta.url),"utf8"));
const cli=fileURLToPath(new URL("../"+(manifest.mcp?.args[0]??manifest.command[1]),import.meta.url));
const id="example";
const labels={connectors:"Example · Mail",sources:"Orders · Inbox"};
function fixture(t,type="project"){
  const dir=mkdtempSync(join(tmpdir(),"workspace-tools-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=workspace(dir,{});
  const call=(action,input={})=>execute(run,action,{id,...input});
  const read=()=>call("read");
  const save=(action,fields)=>call(action,{revision:read().revision,...fields});
  const command=(args,input="")=>spawnSync(process.execPath,[cli,...args],{
    env:{HOME:dir,PATH:process.env.PATH},encoding:"utf8",input});
  call("create",{type,name:"Example",month:"2027-01",supervisor:"Sam",connections:labels});
  const stored=()=>JSON.parse(readFileSync(join(dir,id+".rudi.json"),"utf8"));
  return {dir,run,call,save,read,stored,command};
}

test("CLI discovery and MCP use the manifest and the same schemas",t=>{
  const {command}=fixture(t);
  const out=command(["mcp"],'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  assert.deepEqual(JSON.parse(out.stdout).result.tools,tools);
  assert.deepEqual(tools.map(t=>t.name).sort(),[...manifest.provides.tools].sort());
  assert.equal(new Set(tools.map(t=>t.name)).size,tools.length);
  for(const key of ["documents","projects_brief"]){
    const spec=JSON.parse(command(["--help",key]).stdout);
    assert.deepEqual(spec,tools.find(t=>t.name===spec.name));
  }
  assert.notEqual(command(["--help","unknown"]).status,0);
  const help=command(["--help"]).stdout;
  for(const tool of tools)assert.ok(help.includes(tool.name));
});

for(const type of ["project","campaign","role"]){
  test(type+" patches labels without changing older notes or granting access",t=>{
    const {call,save,stored,read}=fixture(t,type);
    assert.equal(stored().version,5);
    const manager=read().plan.team.find(m=>m.type==="agent");
    const member={name:manager.name,teamGroup:"Delivery",skills:manager.skills+" · Research",
      context:"Orders",connectors:"Old note, keep it"};
    save("member",{previous:manager.name,member});
    const before=call("connections");
    save("brief",{connections:{sources:""}});
    assert.deepEqual(call("connections").connections,{...labels,sources:""});
    assert.throws(()=>call("brief",{revision:before.revision,connections:labels}),/changed/);
    for(const connections of [{},{secret:"x"},{sources:["x"]},{sources:"x".repeat(601)}])
      assert.throws(()=>save("brief",{connections}));
    save("brief",{connections:{connectors:""}});
    assert.equal(stored().version,1);
    const after=call("inbox",{name:manager.name}).member;
    for(const [key,value] of Object.entries(member))assert.equal(after[key],value);
    assert.equal(after.supervisor,"Sam");
    assert.equal(after.access,undefined);
    assert.doesNotMatch(JSON.stringify(call("report")),/Orders · Inbox|Old note|Example · Mail/);
  });
}

test("CLI and stdio share document IDs, metadata, revisions and safe unlink",t=>{
  const {dir,save,read,call,command,stored}=fixture(t);
  save("task",{task:{name:"Draft",start:"2027-01-07"}});
  const taskId=read().plan.tasks[0].id;
  const cliWrite=command(["document",JSON.stringify({id,revision:read().revision,
    document:{title:"Outline",url:"https://example.org/private-link"}}),"--direct","--dir",dir]);
  assert.equal(cliWrite.status,0,cliWrite.stderr);
  assert.doesNotMatch(cliWrite.stdout,/private-link/);
  const {revision,document:{id:documentId}}=JSON.parse(cliWrite.stdout);
  const link={taskId,documentId,operation:"link"};
  const req=(name,args)=>JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",
    params:{name:"projects_"+name,arguments:{id,...args}}})+"\n";
  const out=command(["mcp","--direct","--dir",dir],req("task_document",{...link,revision}));
  const result=JSON.parse(JSON.parse(out.stdout).result.content[0].text);
  assert.deepEqual(result.document.taskIds,[taskId]);
  assert.equal(stored().version,5);
  assert.equal(save("task_document",link).changed,false);
  assert.throws(()=>call("task_document",{...link,revision}),/changed/);
  assert.equal(call("documents",{taskId,query:"LINE"}).total,1);
  assert.equal(call("documents",{recordId:documentId,offset:1}).items.length,0);
  save("brief",{connections:{sources:"",connectors:""}});
  assert.equal(stored().version,4);
  for(const fields of [{taskId:"none"},{documentId:"none"},{operation:"delete"}])
    assert.throws(()=>save("task_document",{...link,...fields}));
  const probe=command(["mcp","--report-only",id,"--direct","--dir",dir],
    req("documents",{})+req("task_document",{revision:read().revision,...link,operation:"unlink"}));
  assert.equal(probe.status,0,probe.stderr);
  for(const line of probe.stdout.trim().split("\n"))assert.equal(JSON.parse(line).error.code,-32601);
  assert.equal(save("task_document",{...link,operation:"unlink"}).changed,true);
  assert.equal(stored().version,1);
  assert.equal(call("documents").total,1);
  assert.deepEqual(call("documents").items[0].taskIds,[]);
});

test("document edits cannot expose or overwrite embedded files",t=>{
  const {run,save,call,stored}=fixture(t);
  const {revision,plan}=run("read",{id});
  const original={id:"one",title:"Draft",filename:"private.txt",data:"YWJj"};
  run("replace",{id,revision,plan:{...plan,library:{folders:["Drafts"],items:[original]}}});
  for(const document of [{url:"http://example.org",title:"Unsafe"},{id:"missing",title:"A"},
    {id:"one",url:"https://example.org"},{id:"one",data:"YQ=="},{id:"one",folder:"Missing"}])
    assert.throws(()=>save("document",{document}));
  const edit=save("document",{document:{id:"one",title:"Updated",folder:"Drafts"}});
  assert.equal(edit.document.kind,"file");
  assert.equal(stored().plan.library.items[0].data,original.data);
  assert.doesNotMatch(JSON.stringify([call("documents"),edit]),/YWJj|private.txt|digest/);
});

test("categorized operation retains connections and linked documents across CLI sessions",t=>{
  const dir=mkdtempSync(join(tmpdir(),"workspace-operation-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const command=(verb,args={})=>{
    const result=spawnSync(process.execPath,[cli,"--workspace-tree","--direct","--dir",dir,
      verb,JSON.stringify({id,...args})],{env:{HOME:dir,PATH:process.env.PATH},encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout);
  };
  command("create",{type:"operation",name:"Inbox",month:"2027-01",connections:labels});
  const first=command("read");
  assert.equal(first.plan.type,"role");
  command("task",{revision:first.revision,task:{name:"Review",start:"2027-01-07"}});
  const {revision,plan}=command("read");
  const taskId=plan.tasks[0].id;
  const added=command("document",{revision,document:{title:"Guide",url:"https://example.org/guide"}});
  command("task_document",{revision:added.revision,taskId,documentId:added.document.id,operation:"link"});
  assert.equal(command("documents",{taskId}).items[0].id,added.document.id);
  assert.deepEqual(command("connections").connections,labels);
  assert.equal(JSON.parse(readFileSync(join(dir,"operations",id,"initiative.rudi.json"),"utf8")).version,5);
});

test("initiative CLI and MCP aliases share one revision stream and require explicit outreach",t=>{
  const {dir,command}=fixture(t);
  const flags=["--direct","--dir",dir];
  const run=(...args)=>{
    const r=command([...args,...flags]);
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  const social={type:"campaign",id:"social",name:"Social",month:"2027-02"};
  const first=run("initiatives","create",JSON.stringify(social));
  assert.deepEqual(first.plan.capabilities,["deliverables"]);
  const sdk=(name,args)=>{
    const reply=command(["mcp",...flags],JSON.stringify({id:1,jsonrpc:"2.0",method:"tools/call",
      params:{name,arguments:{id:"social",...args}}})+"\n");
    return JSON.parse(reply.stdout).result;
  };
  assert.ok(sdk("outreach_prospects",{}).isError);
  const result=sdk("tasks_save",{revision:first.revision,task:{name:"Write brief",start:"2027-02-02"}});
  assert.ok(!result.isError);
  const {revision}=JSON.parse(result.content[0].text);
  assert.ok(sdk("projects_brief",{revision:first.revision,name:"Stale"}).isError);
  const updated=sdk("initiatives_update",{revision,capabilities:["deliverables","outreach"]});
  assert.ok(!updated.isError);
  assert.ok(!sdk("projects_prospects",{}).isError);
  assert.equal(run("initiatives_read",'{"id":"social"}').plan.tasks.length,1);
  assert.equal(run("initiatives","list").length,2);
  const legacy=run("projects_create",JSON.stringify({...social,id:"another"}));
  assert.deepEqual(legacy.plan.capabilities,["deliverables"]);
  assert.equal(run("initiatives","create",JSON.stringify({...social,id:"weekly",type:"operation"})).plan.type,"role");
});
