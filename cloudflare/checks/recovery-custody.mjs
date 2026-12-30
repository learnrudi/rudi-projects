import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {chmod,link,mkdir,mkdtemp,readFile,realpath,rename,rm,stat,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {verifyRecoveryCustody} from "../recovery-custody.mjs";
import {checksum} from "../storage.mjs";

const operator=fileURLToPath(new URL("../recovery-custody.mjs",import.meta.url));
const privateFile=(path,bytes)=>writeFile(path,bytes,{mode:0o600});
const privateDir=path=>mkdir(path,{mode:0o700});
const pinned=async path=>{
  const {dev,ino}=await stat(path,{bigint:true});
  return {dev:String(dev),ino:String(ino)};
};

async function fixture(t){
  const root=await mkdtemp(join(await realpath(tmpdir()),"custody-check-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const sourceRoot=join(root,"source"),custodyRoot=join(root,"custody");
  await privateDir(sourceRoot);
  await privateDir(custodyRoot);
  const ownerUid=process.getuid();
  const registration={organization:"rudi",ownerUid,operatorUid:ownerUid,sourceRoot,custodyRoot,
    sourceRootIdentity:await pinned(sourceRoot),custodyRootIdentity:await pinned(custodyRoot)};
  const bytes=Buffer.from("Synthetic approved record");
  const point={id:randomUUID(),hash:await checksum(Buffer.from("synthetic paired checkpoint"))};
  const expected={organization:"rudi",project:"synthetic-project",record:"synthetic-record",
    source:"fixture:original",sourceRevision:"revision-1",digest:await checksum(bytes),checkpoint:point.hash};
  const approval={operatorUid:ownerUid,expiresAt:Date.now()+60_000,provenance:{...expected},point,
    sourcePath:"original.txt",copyPath:"retained.txt",manifestPath:"manifest.json",checkpointPath:"checkpoint.json"};
  const source=join(sourceRoot,approval.sourcePath),copy=join(custodyRoot,approval.copyPath);
  const manifest=join(custodyRoot,approval.manifestPath),checkpoint=join(custodyRoot,approval.checkpointPath);
  await Promise.all([
    privateFile(source,bytes),privateFile(copy,bytes),
    privateFile(manifest,JSON.stringify(expected)),privateFile(checkpoint,JSON.stringify(point))
  ]);
  return {input:{registration,approval,expected},bytes,source,copy,manifest,checkpoint};
}

test("read-only operator verifies the independently pinned copy and safely reports it",async t=>{
  const {input,bytes,source,copy,manifest,checkpoint}=await fixture(t);
  const tracked=[source,copy,manifest,checkpoint];
  const before=await Promise.all(tracked.map(path=>stat(path,{bigint:true})));
  const evidence=await verifyRecoveryCustody(input);
  assert.deepEqual(evidence,{digest:input.expected.digest,bytes:bytes.length});

  const result=spawnSync(process.execPath,[operator],{input:JSON.stringify(input),encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),{verified:true,bytes:bytes.length});
  assert.equal(result.stderr,"");
  assert.deepEqual(await readFile(source),bytes);
  assert.deepEqual(await readFile(copy),bytes);
  const after=await Promise.all(tracked.map(path=>stat(path,{bigint:true})));
  assert.deepEqual(after.map(row=>[row.ino,row.size,row.ctimeNs,row.mtimeNs]),
    before.map(row=>[row.ino,row.size,row.ctimeNs,row.mtimeNs]));
});

test("the authorized operator, owning organization and independently current scope must match",async t=>{
  const {input}=await fixture(t);
  const {registration,approval,expected}=input;
  const absentApproval={...input,approval:undefined};
  await assert.rejects(verifyRecoveryCustody(absentApproval),/owner or operator/);
  for(const invalid of [
    {...input,registration:{...registration,organization:"another-organization"}},
    {...input,registration:{...registration,ownerUid:registration.ownerUid+1}},
    {...input,registration:{...registration,operatorUid:registration.operatorUid+1}},
    {...input,approval:{...approval,operatorUid:approval.operatorUid+1}},
    {...input,approval:{...approval,expiresAt:Date.now()-1}}
  ])await assert.rejects(verifyRecoveryCustody(invalid),/registration|operator|expired/);
  for(const [key,value] of Object.entries({
    organization:"another-organization",project:"other-project",record:"other-record",source:"other:record",
    sourceRevision:"revision-2",digest:"0".repeat(64),checkpoint:"0".repeat(64)
  })){
    await assert.rejects(verifyRecoveryCustody({...input,expected:{...expected,[key]:value}}),/scope differs/);
  }
  await assert.rejects(verifyRecoveryCustody({...input,approval:{...approval,
    point:{...approval.point,hash:"a".repeat(64)}}}),/scope differs/);
  await assert.rejects(verifyRecoveryCustody({...input,approval:{...approval,
    point:{...approval.point,id:"1234"}}}),/scope differs/);
});

test("retained metadata rejects conflicting duplicate fields even with escaped keys",async t=>{
  const {input,manifest,checkpoint}=await fixture(t);
  const original=JSON.stringify(input.expected);
  await privateFile(manifest,'{"sourceRevision":"older",'+original.slice(1));
  await assert.rejects(verifyRecoveryCustody(input),/Invalid recovery custody JSON/);
  await privateFile(manifest,JSON.stringify(input.expected,null,2));
  const point=JSON.stringify(input.approval.point);
  await privateFile(checkpoint,'{"\\u0069d":"other",'+point.slice(1));
  await assert.rejects(verifyRecoveryCustody(input),/Invalid recovery custody JSON/);
  await privateFile(checkpoint,point);
  assert.equal((await verifyRecoveryCustody(input)).digest,input.expected.digest);
});

test("altered or missing retained evidence is refused without disclosing local paths",async t=>{
  const {input,bytes,copy,manifest,checkpoint}=await fixture(t);
  const {approval,expected}=input;
  await privateFile(manifest,JSON.stringify({...expected,sourceRevision:"revision-2"}));
  await assert.rejects(verifyRecoveryCustody(input),/retained evidence differs/);
  await privateFile(manifest,"{");
  await assert.rejects(verifyRecoveryCustody(input),/Invalid recovery custody JSON/);
  await privateFile(manifest,JSON.stringify(expected));

  await privateFile(checkpoint,JSON.stringify({...approval.point,id:randomUUID()}));
  await assert.rejects(verifyRecoveryCustody(input),/retained evidence differs/);
  await privateFile(checkpoint,JSON.stringify({...approval.point,hash:"0".repeat(64)}));
  await assert.rejects(verifyRecoveryCustody(input),/retained evidence differs/);
  await privateFile(checkpoint,JSON.stringify(approval.point));
  await privateFile(copy,Buffer.alloc(bytes.length,0x61));
  await assert.rejects(verifyRecoveryCustody(input),/copy checksum differs/);
  await rm(copy);
  await assert.rejects(verifyRecoveryCustody(input),{message:"Recovery custody filesystem verification failed"});
  const command=spawnSync(process.execPath,[operator],{input:JSON.stringify(input),encoding:"utf8"});
  assert.equal(command.status,1);
  assert.equal(command.stdout,"");
  assert.equal(command.stderr,"Recovery custody verification failed\n");
});

test("path escapes, symlinks, hard links and substitution of a registered directory fail",async t=>{
  const {input,source,copy,bytes}=await fixture(t);
  const {approval,registration}=input;
  for(const copyPath of [copy,"../source/original.txt","./retained.txt","nested//retained.txt","nested\\retained.txt",
    approval.manifestPath]){
    await assert.rejects(verifyRecoveryCustody({...input,approval:{...approval,copyPath}}),/Invalid recovery custody path/);
  }
  const aliasDir=join(registration.custodyRoot,"alias-dir");
  await symlink(registration.sourceRoot,aliasDir);
  await assert.rejects(verifyRecoveryCustody({...input,approval:{...approval,copyPath:"alias-dir/original.txt"}}),
    /Unsafe recovery custody directory/);
  await rm(copy);
  await symlink(source,copy);
  await assert.rejects(verifyRecoveryCustody(input),/Unsafe recovery custody file/);
  await rm(copy);
  await link(source,copy);
  await assert.rejects(verifyRecoveryCustody(input),/Unsafe recovery custody file/);
  await rm(copy);

  const previous=join(dirname(registration.custodyRoot),"previous-custody");
  await rename(registration.custodyRoot,previous);
  await privateDir(registration.custodyRoot);
  await privateFile(copy,bytes);
  await assert.rejects(verifyRecoveryCustody(input),/root differs from registration/);
  await rm(registration.custodyRoot,{recursive:true});
  await symlink(previous,registration.custodyRoot);
  await assert.rejects(verifyRecoveryCustody(input),/Unsafe recovery custody directory/);
});

test("an exposed file, source or directory invalidates custody",async t=>{
  const {input,source,copy,manifest,checkpoint}=await fixture(t);
  for(const path of [source,copy,manifest,checkpoint]){
    await chmod(path,0o640);
    await assert.rejects(verifyRecoveryCustody(input),/Unsafe recovery custody file/);
    await chmod(path,0o600);
  }
  for(const path of [input.registration.custodyRoot,input.registration.sourceRoot]){
    await chmod(path,0o750);
    await assert.rejects(verifyRecoveryCustody(input),/Unsafe recovery custody directory/);
    await chmod(path,0o700);
  }
  const parent=dirname(input.registration.custodyRoot);
  await chmod(parent,0o770);
  await assert.rejects(verifyRecoveryCustody(input),/Unsafe recovery custody directory/);
  await chmod(parent,0o700);
});

test("a Darwin ACL can invalidate otherwise private mode bits",{skip:process.platform!=="darwin"},async t=>{
  const {input,copy}=await fixture(t);
  const acl=spawnSync("/bin/chmod",["+a","everyone allow read",copy],{encoding:"utf8"});
  assert.equal(acl.status,0,acl.stderr);
  assert.equal((await stat(copy)).mode&0o777,0o600);
  await assert.rejects(verifyRecoveryCustody(input),/Unsafe recovery custody ACL/);
});
