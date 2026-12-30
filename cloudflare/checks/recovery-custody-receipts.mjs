import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";
import {chmod,link,mkdir,mkdtemp,open,readFile,realpath,readdir,rename,rm,stat,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {openMigrationReceipts} from "../recovery-custody-receipts.mjs";
import {evidenceHash} from "../rudi-upgrade-evidence.mjs";

const sha=character=>character.repeat(64);
const blocked={message:"Migration receipt storage could not be verified"};

async function fixture(t){
  const base=await mkdtemp(join(await realpath(tmpdir()),"migration-receipts-"));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const root=join(base,"restricted");
  await mkdir(root,{mode:0o700});
  const {dev,ino}=await stat(root,{bigint:true});
  const uid=process.getuid();
  const origin={deployment:sha("a"),lease:sha("b"),epoch:null,source:sha("c"),legacy:sha("d"),baseline:sha("e")};
  const point={id:randomUUID(),hash:sha("f")};
  const key=evidenceHash([origin.deployment,point]);
  const registration={organization:"rudi",root,rootIdentity:{dev:String(dev),ino:String(ino)},
    ownerUid:uid,operatorUid:uid,key,expiresAt:Date.now()+120_000};
  const verified={origin:evidenceHash(origin),ledger:{owner:sha("1"),version:2,applied:[
    {id:1,checksum:sha("2"),appliedAt:1,outcome:"applied"},{id:2,checksum:sha("3"),appliedAt:2,outcome:"applied"}
  ]},point};
  const store=await openMigrationReceipts(registration);
  return {base,root,registration,key,origin,verified,store,
    originFile:join(root,key+".origin.json"),verifiedFile:join(root,key+".verified.json")};
}

test("migration receipts survive reopening and link the exact verified phase to the immutable origin",async t=>{
  const {registration,key,origin,verified,store,originFile,verifiedFile}=await fixture(t);
  assert.equal(await store.read(key,"origin"),null);
  assert.equal(await store.read(key,"verified"),null);
  await assert.rejects(store.retain(key,"verified",verified),blocked);
  await store.retain(key,"origin",Object.fromEntries(Object.entries(origin).reverse()));
  await store.retain(key,"verified",verified);
  const reopened=await openMigrationReceipts(registration);
  assert.deepEqual(await reopened.read(key,"origin"),origin);
  assert.deepEqual(await reopened.read(key,"verified"),verified);
  assert.equal((await stat(originFile)).mode&0o777,0o600);
  assert.equal((await stat(verifiedFile)).mode&0o777,0o600);

  const committed=await readFile(originFile);
  await assert.rejects(reopened.retain(key,"origin",origin),blocked);
  assert.deepEqual(await readFile(originFile),committed);
  await assert.rejects(reopened.retain(key,"verified",verified),blocked);
});

test("key, phase, credential and exact proof shape are enforced before any write",async t=>{
  const {root,registration,key,origin,verified,store}=await fixture(t);
  for(const patch of [
    {organization:"foreign"},{operatorUid:registration.operatorUid+1},{ownerUid:registration.ownerUid+1},
    {expiresAt:Date.now()-1},{rootIdentity:{...registration.rootIdentity,ino:"0"}},{key:key.toUpperCase()},
    {root:root+"/."}
  ])await assert.rejects(openMigrationReceipts({...registration,...patch}),blocked);
  for(const selected of ["../elsewhere",sha("1"),key+"\n",key.toUpperCase()]){
    await assert.rejects(store.read(selected,"origin"),blocked);
    await assert.rejects(store.retain(selected,"origin",origin),blocked);
  }
  for(const phase of ["after","../verified","Origin"]){
    await assert.rejects(store.read(key,phase),blocked);
    await assert.rejects(store.retain(key,phase,origin),blocked);
  }
  for(const invalid of [{...origin,privatePath:"elsewhere"},{...origin,epoch:"invalid"},{...origin,source:17}]){
    await assert.rejects(store.retain(key,"origin",invalid),blocked);
  }
  for(const invalid of [{...verified,point:{...verified.point,id:"wrong"}},
    {...verified,ledger:{...verified.ledger,version:1}}]){
    await assert.rejects(store.retain(key,"verified",invalid),blocked);
  }
  assert.deepEqual(await readdir(root),[]);
  const expiredAt=registration.expiresAt+1;
  t.mock.method(Date,"now",()=>expiredAt);
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.retain(key,"origin",origin),blocked);
});

for(const failure of ["file","directory"])for(const phase of ["payload","marker"]){
  test("restart after interrupted "+phase+" "+failure+" sync requires durable evidence",async t=>{
    const {root,registration,key,origin,originFile}=await fixture(t);
    // Inject the fault in a disposable writer process only.
    const hook=`
      import {open} from "node:fs/promises";
      const handle=await open(".","r");
      const prototype=Object.getPrototypeOf(handle),sync=prototype.sync;
      await handle.close();
      let calls=0;
      prototype.sync=async function(){
        const type=(await this.stat()).isDirectory()?"directory":"file";
        if(type===${JSON.stringify(failure)}&&++calls===${phase==="payload"?1:2})throw Error("simulated sync loss");
        return sync.call(this);
      };
    `;
    const writer=fileURLToPath(new URL("../recovery-custody-receipts.mjs",import.meta.url));
    const result=spawnSync(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(hook),writer],{
      cwd:root,input:JSON.stringify({registration,key,phase:"origin",value:origin})
    });
    assert.equal(result.status,1);
    assert.deepEqual(JSON.parse(await readFile(originFile,"utf8")).value,origin);
    const reopened=await openMigrationReceipts(registration);
    if(phase==="payload"){
      assert.deepEqual(await readdir(root),[key+".origin.json"]);
      await assert.rejects(reopened.read(key,"origin"),blocked);
    }else{
      const handle=await open(root,"r"),prototype=Object.getPrototypeOf(handle);
      await handle.close();
      const sync=prototype.sync;
      let attempted=false;
      const stub=t.mock.method(prototype,"sync",async function(){
        if(((await this.stat()).isDirectory()?"directory":"file")===failure){
          attempted=true;
          throw Error("sync still unavailable");
        }
        return sync.call(this);
      });
      try{await assert.rejects(reopened.read(key,"origin"),blocked)}
      finally{stub.mock.restore()}
      assert.ok(attempted);
      assert.deepEqual(await reopened.read(key,"origin"),origin);
    }
    await assert.rejects(reopened.retain(key,"origin",origin),blocked);
  });
}

test("a competing writer cannot overwrite the first persisted phase",async t=>{
  const {registration,key,origin,store}=await fixture(t);
  const rival=await openMigrationReceipts(registration);
  const candidates=[origin,{...origin,legacy:sha("7")}];
  const results=await Promise.allSettled([
    store.retain(key,"origin",candidates[0]),rival.retain(key,"origin",candidates[1])
  ]);
  const winner=results.map(result=>result.status).indexOf("fulfilled");
  assert.notEqual(winner,-1);
  assert.equal(results.filter(result=>result.status==="fulfilled").length,1);
  assert.deepEqual(await store.read(key,"origin"),candidates[winner]);
});

test("changed, torn, misplaced or missing origin evidence leaves the verified receipt unusable",async t=>{
  const {key,origin,verified,store,originFile,verifiedFile}=await fixture(t);
  await store.retain(key,"origin",origin);
  await assert.rejects(store.retain(key,"verified",{...verified,origin:sha("6")}),blocked);
  await store.retain(key,"verified",verified);
  const present=await readFile(originFile);
  const reordered=JSON.parse(present);
  reordered.value=Object.fromEntries(Object.entries(reordered.value).reverse());
  await writeFile(originFile,JSON.stringify(reordered)+"\n");
  assert.deepEqual(await store.read(key,"verified"),verified);
  await writeFile(originFile,'{"version":1,'+present.toString().slice(1));
  await assert.rejects(store.read(key,"origin"),blocked);
  const changed=JSON.parse(present);
  changed.value.source=sha("5");
  await writeFile(originFile,JSON.stringify(changed)+"\n");
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.read(key,"verified"),blocked);
  await writeFile(originFile,present);
  await writeFile(verifiedFile,present);
  await assert.rejects(store.read(key,"verified"),blocked);
  await writeFile(originFile,Buffer.alloc(0));
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.retain(key,"origin",origin),blocked);
  await rm(originFile);
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.retain(key,"origin",origin),blocked);
  await rm(originFile+".durable");
  assert.equal(await store.read(key,"origin"),null);
  await assert.rejects(store.read(key,"verified"),blocked);
});

test("symlinks, hard links, mode changes and directory substitution cannot read or reserve receipts",async t=>{
  const {base,root,registration,key,origin,store,originFile}=await fixture(t);
  const alternate=join(base,"elsewhere");
  await writeFile(alternate,"unrelated",{mode:0o600});
  await symlink(alternate,originFile);
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.retain(key,"origin",origin),blocked);
  assert.equal(await readFile(alternate,"utf8"),"unrelated");
  await rm(originFile);
  await link(alternate,originFile);
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.retain(key,"origin",origin),blocked);
  await rm(originFile);
  await chmod(root,0o770);
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.retain(key,"origin",origin),blocked);
  await chmod(root,0o700);
  const original=join(base,"old-root");
  await rename(root,original);
  await mkdir(root,{mode:0o700});
  await assert.rejects(store.retain(key,"origin",origin),blocked);
  await assert.rejects(openMigrationReceipts(registration),blocked);
  assert.deepEqual(await readdir(root),[]);
  await rm(root,{recursive:true});
  await symlink(original,root,"dir");
  await assert.rejects(store.read(key,"origin"),blocked);
  await assert.rejects(store.retain(key,"origin",origin),blocked);
  assert.deepEqual(await readdir(original),[]);
});
