import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {workspace} from "../src/workspace.mjs";
test("CLI exports the reviewed subset once and leaves the source unchanged",t=>{
  const dir=mkdtempSync(join(tmpdir(),"schedule-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=workspace(dir);
  const {revision}=run("create",{id:"example",name:"Private",month:"2027-04",type:"project"});
  const added=run("task",{id:"example",revision,task:{name:"Draft",start:"2027-04-04"}});
  const profile=join(dir,"profile.json");
  const output=join(dir,"view.html");
  writeFileSync(profile,JSON.stringify({title:"Preview",client:"Example",period:"Q2",updated:"2027-03-04",
    activities:[{id:added.plan.tasks[0].id,kind:"work",title:"Review",group:"Start",team:"Planning"}]}));
  const linked=run("link",{id:"example",revision:added.revision,
    link:{title:"Private review resource",url:"https://private.invalid/hidden",description:"Do not publish"}});
  const cli=fileURLToPath(new URL("../scripts/projects.mjs",import.meta.url));
  const render=()=>spawnSync(process.execPath,[cli,"export",JSON.stringify({id:"example",profile,output}),"--dir",dir],{encoding:"utf8"});
  const first=render();
  assert.equal(first.status,0,first.stderr);
  assert.ok(readFileSync(output,"utf8").includes("Preview"));
  assert.doesNotMatch(readFileSync(output,"utf8"),/private\.invalid|Private review resource|Do not publish/);
  assert.notEqual(render().status,0);
  assert.equal(run("read",{id:"example"}).revision,linked.revision);
});
