// Local compatibility rehearsal. Use only a reviewed, clean prior checkout
// of this application. All plan data and Cloudflare resources are ephemeral.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {realpathSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {migrateRelationships,readRelationshipSchema} from "./relationships-schema.mjs";

const [directory,revision]=process.argv.slice(2);
if(!directory||!/^[0-9a-f]{40}$/.test(revision))
  throw Error("Supply the clean prior checkout and its reviewed full Git revision.");
const root=realpathSync(directory),current=realpathSync(fileURLToPath(new URL("../",import.meta.url)));
const git=(cwd,...args)=>execFileSync("git",args,{cwd,encoding:"utf8"}).trim();
const common=cwd=>realpathSync(git(cwd,"rev-parse","--path-format=absolute","--git-common-dir"));
function verify(){
  if(current===root||root!==realpathSync(git(root,"rev-parse","--show-toplevel"))||
     common(current)!==common(root)||git(root,"rev-parse","HEAD")!==revision||git(root,"status","--porcelain"))
    throw Error("Prior checkout or reviewed revision changed.");
}
verify();
const prior=file=>import(pathToFileURL(join(root,file)).href);
const {fixture,owner}=await prior("cloudflare/workspace-fixture.mjs");
const {examplePlans}=await prior("scripts/examples.mjs");
const {db,send,dispose}=await fixture(undefined,{manager:true});
try{
  const plan=examplePlans().find(item=>item.type==="campaign");
  const save=await send("/workspace/api",owner,{action:"save",plan});
  assert.equal(save.status,200);
  const path="/workspace/plans/"+(await save.json()).slug;
  async function read(){
    const page=await send(path);
    assert.equal(page.status,200);
    return JSON.parse((await page.text()).split('id="baseline">')[1].split("</script>")[0]);
  }
  async function attachments(){
    const response=await send(path+"/files");
    assert.equal(response.status,200);
    const {files,missing}=await response.json();
    assert.ok(files.length&&files.every(item=>item.data));
    assert.equal(missing.length,0);
    return files;
  }
  const baseline=await read(),files=await attachments();
  const installed=await migrateRelationships(db,"rudi");
  assert.equal(installed.ready,true);
  assert.equal(installed.enabled,false);
  assert.deepEqual(await read(),baseline);
  const edit={revision:baseline.edition,plan:{...plan,objective:"After upgrade"}};
  assert.equal((await send(path,owner,edit)).status,200);
  assert.equal((await send(path,owner,edit)).status,409);
  assert.equal((await read()).plan.objective,edit.plan.objective);
  assert.deepEqual(await readRelationshipSchema(db,"rudi"),installed);
  assert.deepEqual(await attachments(),files);
  verify();
  console.log(JSON.stringify({prior:revision,schema:installed.version,files:files.length,save:200,stale:409}));
}finally{await dispose()}
