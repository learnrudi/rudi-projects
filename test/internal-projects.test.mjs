import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {page} from "../src/shell.mjs";
import {createInternalProjects} from "../src/internal-projects.mjs";

const build=fileURLToPath(new URL("../scripts/package-cloud.mjs",import.meta.url));
const uuid=n=>"10000000-0000-4000-8000-00000000000"+n;
const binding={tenantId:uuid(1),workspaceId:uuid(2),projectId:uuid(3),recordDecision:async()=>{}};
const options={identity:{authenticate:async()=>{throw Error("no session")}},
  secureCookies:true,publicOrigin:"https://workspace.example"};
const api=new Proxy({
  ApprovalUiService:class {profile(){return {tenantId:binding.tenantId}}},
  failure:()=>({status:401})
},{get:(target,name)=>name in target?target[name]:()=>{}});

test("build a reproducible standalone server folder with the exact connected page",async t=>{
  const root=mkdtempSync(join(tmpdir(),"projects-host-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  function pack(folder){
    return spawnSync(process.execPath,[build,join(root,folder)],{cwd:root,encoding:"utf8"});
  }
  const a=pack("first"),b=pack("second");
  assert.equal(a.status,0,a.stderr);
  assert.equal(b.status,0,b.stderr);
  assert.notEqual(pack("first").status,0);
  assert.equal(a.stdout,b.stdout);
  const dir=join(root,"first");
  const names=readdirSync(dir).sort();
  assert.deepEqual(names,["display","index","managed-access","managed-request","managed-runtime",
    "shell","team-policy","team-store"].map(name=>name+".mjs"));
  const hash=createHash("sha256");
  for(const name of names){
    const bytes=readFileSync(join(dir,name));
    assert.deepEqual(bytes,readFileSync(join(root,"second",name)));
    assert.doesNotMatch(bytes.toString(),/\.ts["']|proof_policy|@playwright|scripts\/|seedTeam|process\.env|node:fs/);
    hash.update(name+"\0"+bytes.length+"\0").update(bytes);
  }
  assert.equal(a.stdout.trim(),"Projects runtime SHA-256 "+hash.digest("hex"));
  const entry=await import(pathToFileURL(join(dir,"index.mjs")).href);
  const shell=await import(pathToFileURL(join(dir,"shell.mjs")).href);
  assert.ok(shell.page()===page({connected:true}));
  assert.deepEqual(Object.keys(entry),["createInternalProjects"]);
  const host=entry.createInternalProjects(api,options,binding);
  const {path,projectWork}=host;
  assert.equal(path,"/workspaces/"+uuid(2)+"/projects/"+uuid(3)+"/task-editor");
  assert.deepEqual(projectWork.workspaces,[{workspaceId:uuid(2),creators:[]}]);
  assert.equal(projectWork.sharesEnabled,false);
  const outside={scope:{...binding,projectId:uuid(4)},actorId:uuid(5)};
  assert.equal(await projectWork.loadCollaboration(null,outside),null);
  assert.equal(await projectWork.loadCollaboration.resource(null,outside),null);
  assert.deepEqual(await projectWork.loadCollaboration.rows(null,outside),[]);
  const url=options.publicOrigin+path;
  for(const [value,status] of [[url,401],[url+"?as=admin",404],["https://other.example"+path,404]]){
    const response=await host.fetch(new Request(value));
    assert.equal(response.status,status);
    assert.match(response.headers.get("cache-control"),/no-store/);
    assert.doesNotMatch(await response.text(),/no session|<html/i);
  }
});

test("reject unsafe host options, missing services and alternate policy sources before mounting",()=>{
  for(const bad of [{...options,secureCookies:false},{...options,identity:{}},
    {...options,publicOrigin:"http://workspace.example"},{...options,publicOrigin:"https://workspace.example/path"}])
    assert.throws(()=>createInternalProjects(api,bad,binding));
  for(const patch of [{tenantId:uuid(9)},{workspaceId:"*"},{projectId:"../x"},{internalOnly:false},
    {loadCollaboration:()=>{}},{recordDecision:undefined},{rows:3},{sharesEnabled:true}])
    assert.throws(()=>createInternalProjects(api,options,{...binding,...patch}));
  assert.throws(()=>createInternalProjects({},options,binding));
});
