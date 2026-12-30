import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,mkdtemp,readFile,rm,stat,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {createPlan} from "../../src/plan.mjs";
import {holdKey,servingEpoch,whileAvailable} from "../recovery-gate.mjs";
import {recoveryOperator} from "../recovery-operator.mjs";
import {fleet} from "../release-fixture.mjs";
import {rehearsalStore} from "../relationships-drill.mjs";
import {relationshipUpgrade} from "../relationships-operator.mjs";
import {decompose,fileKey,readFileBytes} from "../storage.mjs";

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const privateFile=(path,bytes)=>writeFile(path,bytes,{flag:"wx",mode:0o600});
const readJson=async path=>JSON.parse(await readFile(path,"utf8"));

test("operator preflights grants and recovers only referenced Operation input and result bytes",async t=>{
  const {base}=fleet(t);
  const {registration,query,objects,api}=rehearsalStore(base,"rudi");
  const operator=recoveryOperator({account:registration.account,api},registration,{
    drain:async()=>true,retain:async()=>{}
  });
  const project=base.target.slug,record=crypto.randomUUID();
  const input=Buffer.from("request"),output=Buffer.from("output");
  const key=bytes=>"projects/"+project+"/runs/"+record+"/"+sha256(bytes);
  const document=JSON.stringify({steps:[{file:{size:input.length,digest:sha256(input)},digest:sha256(output)}]});
  query("INSERT INTO operation_records(project,record,kind,version,document,actor,request_key,fingerprint,action) "+
    "VALUES(?,?,'run',1,?,'owner','request','hash','submit')",[project,record,document]);
  for(const bytes of [input,output])objects.set(key(bytes),bytes);
  query("CREATE TABLE unknown_grants(id TEXT)");
  await assert.rejects(operator.capture(),/Unrecognized recovery schema/);
  assert.equal(objects.size,2);
  query("DROP TABLE unknown_grants");
  const point=await operator.capture();
  for(const bytes of [input,output])objects.delete(key(bytes));
  const result=await operator.restorePoint(point);
  assert.equal(result.repaired,2);
  for(const bytes of [input,output])assert.equal(sha256(objects.get(key(bytes))),sha256(bytes));
});

test("recovery holds until a pinned off-bucket copy matches its synthetic Admin original",async t=>{
  const root=await mkdtemp(join(tmpdir(),"relationships-custody-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const admin=join(root,"admin-fixture"),retained=join(root,"approved-recovery");
  await mkdir(admin,{mode:0o700});
  await mkdir(retained,{mode:0o700});
  const original=join(admin,"record.txt"),copy=join(retained,"approved.txt");
  const provenance=join(retained,"provenance.json"),pointPath=join(retained,"checkpoint.json");
  const receiptPath=join(retained,"run.json");

  const {base}=fleet(t);
  const {registration,query,resolve,objects,api,FILES,recovery}=rehearsalStore(base,"rudi");
  const project=base.target.slug,record="custody-record",viewer="viewer@example.org";
  const bytes=Buffer.from("Synthetic approved original for the owning organization.\n");
  const approved={organization:registration.organization,project,record,source:"synthetic-admin:record.txt",
    sourceRevision:"original-1",digest:sha256(bytes)};
  await privateFile(original,bytes);
  await privateFile(copy,await readFile(original));
  const originalStat=await stat(original);
  assert.notEqual(originalStat.ino,(await stat(copy)).ino);
  assert.equal((await stat(retained)).mode&0o777,0o700);

  const plan=createPlan("Synthetic custody","2027-01");
  plan.library={folders:[],items:[{id:record,title:"Approved record",filename:"record.txt",data:bytes.toString("base64")}]};
  const {document,files}=await decompose(plan,project);
  const key=fileKey(project,approved.digest),archive="recovery/v1/files/"+approved.digest;
  assert.equal(sha256(files.get(key)),approved.digest);
  objects.set(key,files.get(key));
  query("UPDATE projects SET document=? WHERE slug=?",[document,project]);
  query("INSERT INTO members VALUES (?,?,'viewer',1)",[project,viewer]);
  const planId=()=>query("SELECT plan_uuid FROM plan_ids WHERE project=?",[project])[0].plan_uuid;
  const savedPlan=()=>query("SELECT revision,document FROM projects WHERE slug=?",[project])[0];
  const originalId=planId(),baseline=savedPlan();
  assert.equal(baseline.document,document);

  const preview=await relationshipUpgrade(registration,resolve);
  const installed=await relationshipUpgrade(registration,resolve,preview.digest);
  assert.equal(installed.version,2);
  assert.equal(installed.enabled,false);
  assert.equal(planId(),originalId);
  assert.equal(sha256(await readFile(original)),approved.digest);

  const operator=recoveryOperator({account:registration.account,api},registration,{
    drain:async()=>{await assert.rejects(servingEpoch(FILES),/Recovery incomplete/);return true;},
    retain:receipt=>privateFile(receiptPath,JSON.stringify(receipt))
  });
  const point=await operator.capture();
  const pinnedProvenance={...approved,checkpoint:point.hash};
  await privateFile(pointPath,JSON.stringify(point));
  await privateFile(provenance,JSON.stringify(pinnedProvenance));
  assert.equal(sha256(objects.get(archive)),approved.digest);
  query("UPDATE members SET enabled=0 WHERE project=? AND email=?",[project,viewer]);
  query("UPDATE projects SET revision='damaged',edited_by='fixture',edited_at='now' WHERE slug=?",[project]);
  const grants=()=>query("SELECT email,role,enabled FROM members WHERE project=? ORDER BY email",[project]);
  const afterWithdrawal=grants();
  objects.delete(key);
  objects.delete(archive);

  await assert.rejects(operator.restorePoint(await readJson(pointPath)),/Missing or corrupt independent copy/);
  const receipt=await readJson(receiptPath);
  assert.equal(recovery.restores,1);
  assert.equal(await (await FILES.get(holdKey)).text(),receipt.id);
  assert.equal((await stat(receiptPath)).mode&0o777,0o600);
  const readLive=()=>whileAvailable({FILES},()=>readFileBytes(FILES,project,approved.digest));
  await assert.rejects(readLive(),/Recovery incomplete/);

  // The test models an approved operator replacing a lost archive using only
  // the pinned, independently retained manifest and file. No source reader is installed.
  async function replenish(manifestPath,copyPath){
    assert.equal(await (await FILES.get(holdKey)).text(),receipt.id);
    const candidate=await readFile(copyPath);
    const proof=await operator.verifyCopy(receipt,pinnedProvenance,await readJson(manifestPath),candidate);
    assert.deepEqual(proof,{digest:approved.digest,bytes:bytes.length});
    assert.equal(objects.has(archive),false);
    objects.set(archive,candidate);
  }
  const wrongSource=join(retained,"wrong-source.json"),damagedCopy=join(retained,"damaged.txt");
  await privateFile(wrongSource,JSON.stringify({...pinnedProvenance,organization:"another-organization"}));
  await privateFile(damagedCopy,Buffer.alloc(bytes.length,0x78));
  await assert.rejects(replenish(wrongSource,copy),/provenance differs/);
  await assert.rejects(replenish(provenance,damagedCopy),/checksum differs/);
  for(const [change,reason] of [
    [{organization:"another-organization"},/provenance/],
    [{checkpoint:"0".repeat(64)},/provenance/],
    [{project:"other-project"},/destination/],
    [{record:"unrelated-item"},/record differs/]
  ]){
    const mismatch={...pinnedProvenance,...change};
    await assert.rejects(operator.verifyCopy(receipt,mismatch,mismatch,bytes),reason);
  }
  await assert.rejects(operator.verifyCopy(receipt,pinnedProvenance,
    {...pinnedProvenance,sourceRevision:"wrong-version"},bytes),/provenance/);
  query("UPDATE projects SET client='foreign' WHERE slug=?",[project]);
  await assert.rejects(operator.verifyCopy(receipt,pinnedProvenance,pinnedProvenance,bytes),/project differs/);
  query("UPDATE projects SET client=? WHERE slug=?",[registration.client,project]);
  assert.equal(objects.has(archive),false);
  await assert.rejects(readLive(),/Recovery incomplete/);

  await replenish(provenance,copy);
  await assert.rejects(readLive(),/Recovery incomplete/);
  await assert.rejects(operator.resume({...receipt,hash:"0".repeat(64)}),/changed recovery evidence/);
  const result=await operator.resume(await readJson(receiptPath));
  await assert.rejects(operator.verifyCopy(receipt,pinnedProvenance,pinnedProvenance,bytes),/already released/);
  assert.equal(result.repaired,1);
  assert.equal(recovery.restores,1);
  assert.equal(await servingEpoch(FILES),receipt.id);
  assert.equal(sha256(await readLive()),approved.digest);
  assert.equal(planId(),originalId);
  assert.deepEqual(savedPlan(),baseline);
  assert.deepEqual(grants(),afterWithdrawal);
  assert.equal(grants().find(row=>row.email===viewer).enabled,0);
  assert.deepEqual(await readFile(original),bytes);
  assert.equal((await stat(original)).ino,originalStat.ino);
  assert.equal(sha256(await readFile(copy)),approved.digest);
  assert.deepEqual(await readJson(provenance),pinnedProvenance);
  assert.deepEqual(await readJson(pointPath),point);
  assert.deepEqual(await readJson(receiptPath),receipt);
});
