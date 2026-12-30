import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,realpath,mkdir,rm,stat,writeFile} from "node:fs/promises";
import {readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pilot} from "../account.mjs";
import {fleet} from "../release-fixture.mjs";
import {rehearsalStore} from "../relationships-drill.mjs";
import {recoveryOperator} from "../recovery-operator.mjs";
import {openMigrationReceipts} from "../recovery-custody-receipts.mjs";
import {rudiUpgradeTarget} from "../rudi-upgrade-target.mjs";
import {evidenceHash} from "../rudi-upgrade-evidence.mjs";
import {runMigrationSession} from "../rudi-upgrade-bindings.mjs";
import {openRudiUpgrade} from "../rudi-upgrade.mjs";
import {signature} from "../client-access.mjs";
import {checksum,fileKey} from "../storage.mjs";
import {holdKey} from "../recovery-gate.mjs";

async function custodyFiles(t,point,bytes,digest){
  const root=await mkdtemp(join(await realpath(tmpdir()),"supervised-upgrade-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const sourceRoot=join(root,"source"),custodyRoot=join(root,"retained");
  const identity=async dir=>{
    await mkdir(dir,{mode:0o700});
    const {dev,ino}=await stat(dir,{bigint:true});
    return {dev:String(dev),ino:String(ino)};
  };
  const operatorUid=process.getuid();
  const registration={sourceRoot,custodyRoot,organization:"rudi",operatorUid,ownerUid:operatorUid,
    sourceRootIdentity:await identity(sourceRoot),custodyRootIdentity:await identity(custodyRoot)};
  const expected={organization:"rudi",project:pilot.slug,record:"item",source:"example:record",
    sourceRevision:"initial",digest,checkpoint:point.hash};
  const approval={operatorUid,point,expiresAt:Date.now()+300_000,provenance:{...expected},
    sourcePath:"source",copyPath:"copy",manifestPath:"manifest",checkpointPath:"point"};
  const store=(dir,file,value)=>writeFile(join(dir,file),value,{mode:0o600,flag:"wx"});
  await Promise.all([store(sourceRoot,"source",bytes),store(custodyRoot,"copy",bytes),
    store(custodyRoot,"manifest",JSON.stringify(expected)),store(custodyRoot,"point",JSON.stringify(point))]);
  return {registration,expected,approval};
}

async function simulation(t,additionalClient){
  let peerBefore,peer;
  t.after(async()=>{if(peerBefore)assert.deepEqual(await peer.inventory(),peerBefore)});
  const {base,one}=fleet(t);
  peer=rehearsalStore(one,crypto.randomUUID());
  peerBefore=await peer.inventory();
  const store=rehearsalStore(base,"rudi"),{registration,query,objects,DB,FILES}=store;
  const bytes=new TextEncoder().encode("Private file"),digest=await checksum(bytes);
  const file=fileKey(pilot.slug,digest);
  objects.set(file,bytes);
  const item={id:"item",filename:"example.txt",digest,storedBytes:bytes.length};
  query("UPDATE projects SET document=json_set(document,'$.library',json(?))",
    [JSON.stringify({items:[item],folders:[]})]);
  base.db.exec(readFileSync(new URL("../schema.sql",import.meta.url),"utf8"));
  if(additionalClient)query("INSERT INTO projects(slug,client,revision,document,active) "+
    "SELECT 'extra-workspace',?,revision,json_remove(document,'$.library'),active FROM projects WHERE slug=?",[additionalClient,pilot.slug]);
  const state={...base.data.resources,db:registration.uuid,releaseVersion:base.version};
  const deployment={version:base.version,tag:state.workerTag,bindings:store.resolve(pilot.worker).bindings};
  const root="/workers/scripts/"+pilot.worker;
  const operator={account:registration.account,email:query("SELECT email FROM members")[0].email,
    async api(path,options){
      if(path===root+"/deployments?per_page=100")return {deployments:[{versions:[{version_id:deployment.version,percentage:100}]}]};
      if(path===root+"/versions/"+deployment.version)return {id:deployment.version,resources:{
        script:{etag:deployment.tag},bindings:deployment.bindings}};
      return store.api(path,options);
    }};
  const point=await recoveryOperator(operator,registration,{drain:async()=>false,retain:async()=>{}}).capture();
  const custody=await custodyFiles(t,point,bytes,digest);
  const records=new Map(),approvals=new Map();
  function approve(proof){
    const id=signature(crypto.randomUUID());
    approvals.set(id,proof);
    return id;
  }
  const receipts={read:async(key,phase)=>structuredClone(records.get(key+phase)??null),
    retain:async(key,phase,value)=>{assert.ok(!records.has(key+phase));records.set(key+phase,value)}};
  const writers={web:"drained",mcp:"drained",direct:"drained",scheduled:"drained"};
  const maintenance={check:async deployment=>({deployment,lease:signature("hold"),exclusive:true,writers,checkpoint:point.hash,restoreReady:true,
    observedAt:Date.now(),expiresAt:Date.now()+60_000}),consume:async({proof,approvalId})=>{
    if(approvals.get(approvalId)!==proof)return false;
    return approvals.delete(approvalId);
  }};
  const launch={resources:structuredClone(state),projects:[]};
  const config={operator,readRegistration:async()=>({anchor:state,launch}),
    bindings:async()=>({DB,FILES}),maintenance,receipts,custody};
  const version=()=>query("SELECT 1 FROM sqlite_schema WHERE name='relationship_migrations'").length?
    query("SELECT count(*) AS n FROM relationship_migrations")[0].n:0;
  return {approve,store,query,point,file,objects,writers,config,deployment,records,version,open:()=>openRudiUpgrade(config)};
}

test("preview is read only, then exact approval migrates and verifies an independent post-point",async t=>{
  const x=await simulation(t);
  const initial=await x.store.inventory();
  const operator=await x.open(),preview=await operator.preview();
  assert.deepEqual(preview.pending,[1,2]);
  assert.deepEqual(initial,await x.store.inventory());
  assert.equal(x.records.size,0);
  assert.deepEqual(await operator.apply(preview.proof,x.approve(preview.proof)),{version:2,enabled:false,opportunities:false,verified:true});
  assert.equal(x.records.size,2);
  const current=await (await x.open()).preview();
  assert.equal(current.complete,true);
  assert.deepEqual(current.pending,[]);
  await assert.rejects(operator.apply(preview.proof,x.approve(preview.proof)),/Fresh review/);
  await assert.rejects((await x.open()).apply(current.proof,x.approve(current.proof)),/Review current/);
  assert.equal(x.store.recovery.restores,0);
});

test("lost writer drain after step one preserves the origin and needs a new review of step two",async t=>{
  const x=await simulation(t);
  const inspect=x.config.maintenance.check;
  x.config.maintenance.check=async id=>{
    if(x.version()===1)x.writers.direct="active";
    return inspect(id);
  };
  const op=await x.open(),{proof}=await op.preview();
  await assert.rejects(op.apply(proof,x.approve(proof)),/writer drain/);
  assert.equal(x.version(),1);
  x.writers.direct="drained";
  x.config.maintenance.check=inspect;
  x.config.custody.approval.point={hash:x.point.hash,id:x.point.id};
  x.config.custody.expected=Object.fromEntries(Object.entries(x.config.custody.expected).reverse());
  const resumed=await x.open(),next=await resumed.preview();
  assert.deepEqual(next.pending,[2]);
  assert.notEqual(next.proof,proof);
  await assert.rejects((await x.open()).apply(proof,x.approve(proof)),/Review current/);
  assert.equal((await resumed.apply(next.proof,x.approve(next.proof))).verified,true);
  assert.equal(x.version(),2);
});

for(const [name,change] of [
  ["disabled member change",x=>x.query("INSERT INTO members VALUES(?,?,'viewer',0)",[pilot.slug,"test@example.org"])],
  ["build change",x=>{x.deployment.tag="other"}],
  ["binding substitution",x=>{x.deployment.bindings.find(b=>b.name==="DB").id=crypto.randomUUID()}],
  ["open writer",x=>{x.writers.mcp="active"}],
  ["lost file",x=>x.objects.delete(x.file)],
  ["lost archive",x=>x.objects.delete("recovery/v1/files/"+x.config.custody.expected.digest)],
  ["recovery hold",x=>x.objects.set(holdKey,new Uint8Array(36))],
  ["expired approval",x=>{x.config.custody.approval.expiresAt=1}],
  ["wrong checkpoint",x=>x.objects.delete("recovery/v1/runs/"+x.point.id+".json")],
  ["no human approval",x=>{x.config.maintenance.consume=async()=>false}]
]){
  test("no migration on "+name,async t=>{
    const x=await simulation(t),{proof}=await (await x.open()).preview();
    change(x);
    await assert.rejects(async()=>{await (await x.open()).apply(proof,x.approve(proof))});
    assert.equal(x.version(),0);
    assert.equal(x.records.size,0);
  });
}

test("only one native session supplies all evidence and DDL for a run",async t=>{
  const x=await simulation(t);
  let opens=0;
  x.config.bindings=async()=>({FILES:x.store.FILES,DB:{withSession(mode){
    assert.equal(++opens,1);
    return x.store.DB.withSession(mode);
  }}});
  const op=await x.open(),{proof}=await op.preview();
  await op.apply(proof,x.approve(proof));
  assert.equal(opens,1);
});

test("a missing independent readback after initial retention never reaches DDL",async t=>{
  const x=await simulation(t),read=x.config.receipts.read;
  let reads=0;
  x.config.receipts.read=async(key,phase)=>{
    const value=await read(key,phase);
    return phase==="origin"&&value&&++reads>1?null:value;
  };
  const op=await x.open(),{proof}=await op.preview();
  await assert.rejects(op.apply(proof,x.approve(proof)),/original/);
  assert.equal(x.version(),0);
});

test("a failed post-point can be completed under fresh approval without another schema change",async t=>{
  const x=await simulation(t),retain=x.config.receipts.retain;
  x.config.receipts.retain=async(key,phase,value)=>{
    if(phase==="verified")throw Error("retention unavailable");
    return retain(key,phase,value);
  };
  const op=await x.open(),{proof}=await op.preview();
  const first=x.approve(proof);
  await assert.rejects(op.apply(proof,first),/retention unavailable/);
  const rows=x.query("SELECT * FROM relationship_migrations");
  assert.equal(rows.length,2);
  const next=await x.open(),pending=await next.preview();
  assert.equal(pending.complete,false);
  assert.equal(pending.version,2);
  await assert.rejects(next.apply(pending.proof,first),/exact human approval/);
  const reused=x.approve(pending.proof);
  await assert.rejects((await x.open()).apply(pending.proof,reused),/retention unavailable/);
  x.config.receipts.retain=retain;
  await assert.rejects((await x.open()).apply(pending.proof,reused),/exact human approval/);
  await (await x.open()).apply(pending.proof,x.approve(pending.proof));
  assert.deepEqual(x.query("SELECT * FROM relationship_migrations"),rows);
  assert.equal(x.store.recovery.restores,0);
});

test("private receipts survive a process boundary with no reapplication",async t=>{
  const x=await simulation(t);
  const {deployment}=await rudiUpgradeTarget(x.config.operator,x.config.readRegistration);
  const root=await mkdtemp(join(await realpath(tmpdir()),"migration-evidence-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const info=await stat(root,{bigint:true});
  const rootIdentity={dev:String(info.dev),ino:String(info.ino)};
  const key=evidenceHash([deployment,x.point]);
  const registration={organization:"rudi",root,rootIdentity,ownerUid:process.getuid(),operatorUid:process.getuid(),
    key,expiresAt:Date.now()+90_000};
  x.config.receipts=await openMigrationReceipts(registration);
  const op=await x.open(),initial=await op.preview();
  assert.equal(initial.deployment,deployment);
  assert.equal(initial.steps.length,2);
  assert.ok(initial.steps.every(s=>/^[0-9a-f]{64}$/.test(s.checksum)));
  const result=await op.apply(initial.proof,x.approve(initial.proof));
  assert.equal(result.verified,true);
  x.config.receipts=await openMigrationReceipts(registration);
  assert.equal((await (await x.open()).preview()).complete,true);
  const post=await x.config.receipts.read(key,"verified");
  x.objects.delete("recovery/v1/runs/"+post.point.id+".json");
  await assert.rejects((await x.open()).preview(),/Checkpoint/);
});

test("an identity mismatch cannot even open native bindings",async t=>{
  const x=await simulation(t);
  let attempted=false;
  x.config.bindings=async()=>{attempted=true};
  const {anchor,launch}=await x.config.readRegistration();
  x.config.readRegistration=async()=>({anchor,launch:{...launch,resources:{...launch.resources,db:crypto.randomUUID()}}});
  await assert.rejects(x.open(),/registration/);
  assert.equal(attempted,false);
});

test("the entire launch must be ready and pinned across inspections and approvals",async t=>{
  const x=await simulation(t);
  const {launch}=await x.config.readRegistration();
  const target=await rudiUpgradeTarget(x.config.operator,x.config.readRegistration);
  const op=await x.open(),{proof}=await op.preview();
  const project={slug:"another-project",live:false,seeded:false};
  launch.projects.push(project);
  await assert.rejects(target.inspect(),/receipt changed/);
  const open=x.config.bindings;
  x.config.bindings=async()=>assert.fail("opened a pending registration");
  await assert.rejects(x.open(),/not pinned/);
  project.live=true;
  await assert.rejects(x.open(),/not pinned/);
  project.seeded=true;
  x.config.bindings=open;
  await assert.rejects(op.apply(proof,x.approve(proof)),/receipt changed/);
  const changed=await rudiUpgradeTarget(x.config.operator,x.config.readRegistration);
  assert.notEqual(changed.deployment,target.deployment);
  const mismatched=await x.open();
  await assert.rejects(mismatched.preview(),/Registered projects differ/);
  await assert.rejects(mismatched.apply(proof,x.approve(proof)),/Registered projects differ/);
  assert.equal(x.records.size,0);
  launch.projects.pop();
  launch.previousEditor={version:"new",workerTag:"different"};
  const fresh=await x.open();
  await assert.rejects(fresh.apply(proof,x.approve(proof)),/Review current/);
  launch.projects.push(project);
  launch.projects.push({...project});
  await assert.rejects(x.open(),/not pinned/);
  assert.equal(x.version(),0);
});

test("a checkpoint cannot substitute for a matching registered project inventory",async t=>{
  const x=await simulation(t,"rudi");
  await assert.rejects((await x.open()).preview(),/Registered projects differ/);
  const {launch}=await x.config.readRegistration();
  launch.projects.push({slug:"extra-workspace",live:true,seeded:true});
  assert.equal((await (await x.open()).preview()).version,0);
});

test("independent online projects are outside the launch list",async t=>{
  const x=await simulation(t,"rudi-online");
  assert.equal((await (await x.open()).preview()).version,0);
});

for(const version of [0,1]){
  test("custody expires during the final archive read before step "+(version+1),async t=>{
    const x=await simulation(t);
    const {FILES}=x.store,read=FILES.get.bind(FILES);
    let now=Date.now(),archiveReads=0;
    t.mock.method(Date,"now",()=>now);
    FILES.get=async key=>{
      const file=await read(key);
      if(x.version()===version&&key.startsWith("recovery/v1/files/")&&x.records.size){
        // Version zero also reads the archive in the post-retention review.
        if(++archiveReads===(version===0?2:1))now=x.config.custody.approval.expiresAt;
      }
      return file;
    };
    const op=await x.open(),{proof}=await op.preview();
    await assert.rejects(op.apply(proof,x.approve(proof)),/expired recovery custody/);
    assert.equal(now,x.config.custody.approval.expiresAt);
    assert.equal(x.version(),version);
  });
}

test("unchanged ledger cannot hide changed audit rows before resume",async t=>{
  const x=await simulation(t);
  const read=x.config.maintenance.check;
  x.config.maintenance.check=async deployment=>{
    if(x.version()===1)x.writers.scheduled="active";
    return read(deployment);
  };
  const op=await x.open(),{proof}=await op.preview();
  await assert.rejects(op.apply(proof,x.approve(proof)),/drain/);
  x.config.maintenance.check=read;
  x.writers.scheduled="drained";
  x.query("INSERT INTO edits VALUES(?,?,'owner','date')",[pilot.slug,"changed"]);
  await assert.rejects((await x.open()).preview(),/original/);
  assert.equal(x.version(),1);
});

for(const name of ["origin","checkpoint"]){
  test("missing "+name+" during step one holds step two",async t=>{
    const x=await simulation(t),inspect=x.config.maintenance.check;
    x.config.maintenance.check=async id=>{
      if(x.version()===1){
        if(name==="origin")x.records.clear();
        else x.objects.delete("recovery/v1/runs/"+x.point.id+".json");
      }
      return inspect(id);
    };
    const op=await x.open(),{proof}=await op.preview();
    await assert.rejects(op.apply(proof,x.approve(proof)),/evidence changed|Checkpoint/);
    assert.equal(x.version(),1);
  });
}

test("a missing or expired restore guarantee prevents even a preview",async t=>{
  const x=await simulation(t),inspect=x.config.maintenance.check;
  x.config.maintenance.check=async id=>({...await inspect(id),restoreReady:false});
  await assert.rejects(x.open(),/drain/);
  assert.equal(x.version(),0);
});

test("supervisor scopes and closes each session on preview, refusal and successful apply",async t=>{
  const x=await simulation(t),events=[];
  const runtime=()=>({
    getD1Database:async()=>x.store.DB,getR2Bucket:async()=>x.store.FILES,
    dispose:async()=>events.push("runtime")
  });
  const provider={account:x.config.operator.account,authorize:async()=>true,auth:async()=>{},
    startRemoteProxySession:async()=>({
      remoteProxyConnectionString:new URL("http://127.0.0.1:8888/"),dispose:async()=>events.push("proxy")
    })};
  const run=request=>runMigrationSession({...x.config,provider},request,runtime);
  const {proof}=await run({action:"preview"});
  await assert.rejects(run({action:"apply",proof,approvalId:signature("denied")}),/Migration held/);
  assert.equal(x.version(),0);
  const result=await run({action:"apply",proof,approvalId:x.approve(proof)});
  assert.equal(result.verified,true);
  assert.deepEqual(events,Array(3).fill(["runtime","proxy"]).flat());
});
