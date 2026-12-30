import assert from "node:assert/strict";
import {execFileSync,spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {chmodSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {text} from "node:stream/consumers";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {failure,probe,reorderMs,retentionMs,windowMs} from "../monitor-events.mjs";
import {openMonitor} from "../monitor-store.mjs";

const deployment="a".repeat(32);
const current="b".repeat(20),prior="c".repeat(20);
const epoch=1_800_000_000_000;
const ref=id=>id.toString(16).padStart(32,"0");
const diagnostic=(time,id,overrides={})=>({
  event:failure,service:"workspace",route:"save",release:current,time,status:503,
  reference:ref(id),kind:"unavailable",durationMs:0,...overrides,
});
const healthy=(time,id,overrides={})=>({
  event:probe,service:"workspace",route:"save",release:prior,time,status:200,reference:ref(id),...overrides,
});

function fixture(t,start=epoch){
  const base=mkdtempSync(join(realpathSync(tmpdir()),"workspace-monitor-"));
  const directory=join(base,"private"),path=join(directory,"monitor.sqlite");
  let now=start,store=openMonitor(directory,deployment,()=>now);
  t.after(()=>{
    store.close();
    rmSync(base,{recursive:true,force:true});
  });
  return {
    base,directory,path,
    get store(){return store},
    set time(next){now=next},
    restart(){
      store.close();
      store=openMonitor(directory,deployment,()=>now);
    },
    capture:()=>[...store.readCapture()],
    inspect(sql){
      const db=new DatabaseSync(path);
      try{return db.prepare(sql).all()}finally{db.close()}
    },
  };
}

test("out-of-order faults and probes yield one deterministic pair across restarts and replays",t=>{
  const f=fixture(t);
  const fail=(time,id,options)=>f.store.recordDiagnostic(diagnostic(epoch+time,id,options));
  const pass=(time,id,options)=>f.store.recordVerifiedProbe(healthy(epoch+time,id,options));
  f.time=epoch+7;
  assert.equal(fail(3,3),"accepted");
  assert.equal(fail(1,1),"accepted");
  assert.equal(fail(1,1),"duplicate");
  assert.equal(fail(2,2),"accepted");
  assert.equal(fail(4,4),"accepted");
  assert.equal(fail(5,5,{status:413,kind:"size"}),"accepted");
  assert.equal(fail(6,6,{service:"portal"}),"accepted");
  assert.deepEqual(f.capture(),[]);
  f.restart();
  f.time=epoch+reorderMs+7;
  const [alert]=f.capture();
  assert.deepEqual(alert,{incidentId:alert.incidentId,event:"alert",service:"workspace",route:"save",
    release:current,time:epoch+3,reference:ref(3)});
  assert.match(alert.incidentId,/^[a-f0-9]{64}$/);
  assert.equal(fail(3,3),"late");
  assert.equal(fail(reorderMs+8,8,{reference:ref(3)}),"future");
  f.time=epoch+reorderMs+8;
  assert.equal(fail(reorderMs+8,8,{reference:ref(3)}),"duplicate");

  const next=reorderMs+10;
  f.time=epoch+next+8;
  assert.equal(f.store.recordDiagnostic(healthy(epoch+next,20)),"invalid");
  assert.equal(pass(next,20,{release:current}),"accepted");
  assert.equal(pass(next+1,21),"accepted");
  assert.equal(fail(next+2,22),"accepted");
  assert.equal(pass(next+2,23),"accepted");
  assert.equal(pass(next+3,24),"accepted");
  assert.equal(pass(next+3,25),"accepted");
  assert.equal(pass(next+3,24),"duplicate");
  assert.equal(pass(next+4,26),"accepted");
  f.time=epoch+next+3+reorderMs;
  assert.deepEqual(f.capture(),[alert]);
  f.restart();
  f.time=epoch+next+4+reorderMs;
  const recovery={incidentId:alert.incidentId,event:"recovered",service:"workspace",
    route:"save",release:prior,time:epoch+next+4};
  assert.deepEqual(f.capture(),[alert,recovery]);
  f.restart();
  assert.equal(pass(next+4,26),"late");
  assert.deepEqual(f.capture(),[alert,recovery]);
  f.time=epoch+next+4;
  assert.equal(fail(next+4,27),"late");
  assert.deepEqual(f.capture(),[alert,recovery]);
});

test("five-minute boundaries, same-build recovery and service/route isolation match the incident policy",t=>{
  const f=fixture(t);
  const sequence=[
    [0,1],
    [windowMs,2,{service:"portal",route:"plan"}],
    [windowMs,3,{service:"owner-mcp",route:"mcp"}],
    [windowMs,4,{service:"read-mcp",route:"mcp"}],
    [windowMs,5],
    [windowMs,6,{route:"file"}],
    [windowMs+1,7],
    [windowMs+2,8],
  ];
  for(const [offset,id,options] of sequence){
    const time=epoch+offset;
    f.time=time;
    assert.equal(f.store.recordDiagnostic(diagnostic(time,id,options)),"accepted");
  }
  f.time=epoch+windowMs+2+reorderMs;
  const [{reference}]=f.capture();
  assert.equal(reference,ref(8));

  let time=epoch+windowMs+3+reorderMs;
  for(const [delay,id,options] of [
    [0,9,{route:"file"}],[1,10,{release:current}],[2,11,{}],
    [3,12,{release:current}],[windowMs+4,13,{release:current}],[2*windowMs+4,14,{release:current}],
  ]){
    f.time=time+delay;
    assert.equal(f.store.recordVerifiedProbe(healthy(time+delay,id,options)),"accepted");
  }
  f.time=time+2*windowMs+4+reorderMs-1;
  assert.equal(f.capture().length,1);
  f.time=time+2*windowMs+4+reorderMs;
  const [,recovery]=f.capture();
  assert.equal(recovery.release,current);
  assert.equal(recovery.time,time+2*windowMs+4);

  time+=2*windowMs+5+reorderMs;
  const streams=[{service:"portal",route:"plan"},{service:"owner-mcp",route:"mcp"},
    {service:"read-mcp",route:"mcp"},{route:"file"},{route:"save"}];
  for(const [index,options] of streams.entries()){
    f.time=time+index;
    for(const next of [1,2,3]){
      assert.equal(f.store.recordDiagnostic(diagnostic(time+index,100+index*10+next,options)),"accepted");
    }
  }
  f.time=time+streams.length+reorderMs;
  const newer=f.capture().slice(2);
  assert.deepEqual(newer.map(({service,route})=>[service,route]),[
    ["portal","plan"],["owner-mcp","mcp"],["read-mcp","mcp"],["workspace","file"],["workspace","save"],
  ]);
  assert.notEqual(newer.at(-1).incidentId,recovery.incidentId);
});

test("seven-day expiry erases diagnostic and capture details while preserving the open incident",t=>{
  const f=fixture(t);
  const support="d5b8598d68fe462cad0cf113b877998e";
  for(const id of [1,2,3]){
    const options=id===3?{reference:support}:{};
    assert.equal(f.store.recordDiagnostic(diagnostic(epoch,id,options)),"accepted");
  }
  f.time=epoch+retentionMs-1;
  const [alert]=f.capture();
  assert.equal(alert.reference,support);
  assert.ok(readFileSync(f.path).includes(support));
  assert.equal(f.inspect("SELECT count(*) AS total FROM monitor_events")[0].total,3);
  f.restart();
  f.time=epoch+retentionMs;
  assert.deepEqual(f.capture(),[]);
  assert.equal(f.inspect("SELECT count(*) AS total FROM monitor_events")[0].total,0);
  assert.equal(f.inspect("SELECT last_failure FROM monitor_incidents")[0].last_failure,null);
  assert.ok(!readFileSync(f.path).includes(support));
  for(const id of [4,5]){
    f.time=epoch+retentionMs+id;
    assert.equal(f.store.recordVerifiedProbe(healthy(epoch+retentionMs+id,id)),"accepted");
  }
  f.time=epoch+retentionMs+5+reorderMs;
  assert.deepEqual(f.capture(),[{incidentId:alert.incidentId,event:"recovered",service:"workspace",
    route:"save",release:prior,time:epoch+retentionMs+5}]);
});

test("capture failure rolls back the incident and watermark so a retry can finalize them once",t=>{
  const f=fixture(t);
  for(const id of [1,2,3])assert.equal(f.store.recordDiagnostic(diagnostic(epoch,id)),"accepted");
  const db=new DatabaseSync(f.path);
  db.exec(`CREATE TRIGGER unavailable BEFORE INSERT ON monitor_capture
    BEGIN SELECT RAISE(ABORT,'Synthetic capture failure'); END`);
  f.time=epoch+reorderMs;
  try{
    assert.throws(f.capture,/Synthetic capture failure/);
    assert.equal(f.inspect("SELECT count(*) AS total FROM monitor_incidents")[0].total,0);
    assert.equal(f.inspect("SELECT count(*) AS total FROM monitor_capture")[0].total,0);
    assert.equal(f.inspect("SELECT finalized_through FROM monitor_scope")[0].finalized_through,epoch-reorderMs);
    db.exec("DROP TRIGGER unavailable");
  }finally{db.close()}
  f.restart();
  assert.equal(f.capture().length,1);
  assert.equal(f.capture().length,1);
});

test("a private store locks deployment identity and rejects exported, untrusted or malformed input",t=>{
  const f=fixture(t);
  const secret="customer@example.test";
  const record=input=>f.store.recordDiagnostic(input);
  assert.equal(record(diagnostic(epoch,1,{url:"https://example.test/"+secret})),"invalid");
  assert.equal(record({message:[diagnostic(epoch,2)],exception:secret}),"invalid");
  for(const options of [
    {reference:secret},{release:secret},{service:secret},{route:secret},{kind:secret},
    {durationMs:-1},{time:NaN},{reference:ref(1)+"\n"},{status:200},{status:"503"},
    {time:Number.MAX_SAFE_INTEGER,durationMs:1},
  ]){
    assert.equal(record(diagnostic(epoch,3,options)),"invalid");
  }
  assert.equal(f.store.recordVerifiedProbe(diagnostic(epoch,4)),"invalid");
  assert.equal(f.store.recordVerifiedProbe(healthy(epoch,5,{status:302})),"invalid");
  assert.equal(f.store.recordVerifiedProbe(healthy(epoch,6,{assertion:secret})),"invalid");
  assert.equal(record(diagnostic(epoch,7)),"accepted");
  assert.ok(!readFileSync(f.path).includes(secret));
  assert.equal(f.inspect("SELECT count(*) AS total FROM monitor_events")[0].total,1);
  assert.equal(lstatSync(f.directory).mode&0o777,0o700);
  assert.equal(lstatSync(f.path).mode&0o777,0o600);
  assert.throws(()=>openMonitor(f.directory,"f".repeat(32)),/scope or format mismatch/);
  const link=join(f.base,"copy");
  symlinkSync(f.directory,link);
  assert.throws(()=>openMonitor(link,deployment),/must be private/);
  chmodSync(f.directory,0o755);
  try{assert.throws(()=>openMonitor(f.directory,deployment),/must be private/)}
  finally{chmodSync(f.directory,0o700)}
  chmodSync(f.path,0o644);
  try{assert.throws(()=>openMonitor(f.directory,deployment),/must be private/)}
  finally{chmodSync(f.path,0o600)}
});

test("offline CLI keeps source commands separate and captures the same pair without sending",t=>{
  const start=Date.now()-2*reorderMs;
  const f=fixture(t,start);
  for(const id of [1,2,3])assert.equal(f.store.recordDiagnostic(diagnostic(start,id)),"accepted");
  f.time=start+reorderMs;
  f.store.advance();
  f.time=start+reorderMs+10;
  assert.equal(f.store.recordVerifiedProbe(healthy(start+reorderMs+9,4)),"accepted");
  assert.equal(f.store.recordVerifiedProbe(healthy(start+reorderMs+10,5)),"accepted");
  const cli=fileURLToPath(new URL("../monitor-local.mjs",import.meta.url));
  const run=(command,input="")=>spawnSync(process.execPath,
    [cli,f.directory,deployment,command],{input,encoding:"utf8"});
  const payload=JSON.stringify(healthy(Date.now(),6));
  const warnings=run("diagnostics","private@example.test".repeat(100_000)+"\n"+payload+"\n");
  assert.equal(warnings.status,1);
  assert.deepEqual(JSON.parse(warnings.stdout),{accepted:0,duplicate:0,late:0,future:0,invalid:2});
  assert.doesNotMatch(warnings.stdout+warnings.stderr,/private@example.test/);
  const trusted=run("verified-probes",payload);
  assert.equal(trusted.status,0);
  assert.equal(JSON.parse(trusted.stdout).accepted,1);
  assert.equal(run("maintain").status,0);
  const delivery=run("rehearse"),replay=run("rehearse");
  assert.equal(delivery.status,0);
  assert.deepEqual(JSON.parse(delivery.stdout),{alerts:1,recoveries:1,duplicates:0,held:0});
  assert.deepEqual(JSON.parse(replay.stdout),{alerts:0,recoveries:0,duplicates:2,held:0});
  const first=run("capture"),second=run("capture");
  assert.equal(first.status,0);
  assert.equal(second.stdout,first.stdout);
  const [alert,recovered]=first.stdout.trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(alert.event,"alert");
  assert.equal(recovered.event,"recovered");
  assert.equal(alert.incidentId,recovered.incidentId);
});


test("concurrent local invocations deduplicate replay and finalize one alert",async t=>{
  const start=Date.now();
  const f=fixture(t,start);
  const cli=fileURLToPath(new URL("../monitor-local.mjs",import.meta.url));
  const input=[1,2,3].map(id=>JSON.stringify(diagnostic(start,id))).join("\n");
  async function collect(){
    const child=spawn(process.execPath,[cli,f.directory,deployment,"diagnostics"]);
    const closed=once(child,"close");
    child.stdin.end(input);
    const [stdout,stderr,[code]]=await Promise.all([text(child.stdout),text(child.stderr),closed]);
    assert.equal(code,0,stderr);
    return JSON.parse(stdout);
  }
  const results=await Promise.all([collect(),collect()]);
  assert.equal(results.reduce((total,result)=>total+result.accepted,0),3);
  assert.equal(results.reduce((total,result)=>total+result.duplicate,0),3);
  f.time=start+reorderMs;
  assert.equal(f.capture().length,1);
  f.restart();
  assert.equal(f.capture().length,1);
});


test("an unsafe ancestor cannot create or open a monitor database",t=>{
  const f=fixture(t);
  const alias=join(f.base,"ancestor");
  symlinkSync(f.directory,alias);
  assert.throws(()=>openMonitor(join(alias,"private"),deployment),/without symlinks/);
  assert.ok(!existsSync(join(f.directory,"private")));
  assert.throws(()=>openMonitor(f.base+"/./private",deployment),/canonical absolute/);
  assert.throws(()=>openMonitor(alias+"/",deployment),/canonical absolute/);
  const shared=join(f.base,"shared");
  mkdirSync(shared);
  chmodSync(shared,0o777);
  assert.throws(()=>openMonitor(join(shared,"private"),deployment),/trusted directories/);
  assert.ok(!existsSync(join(shared,"private")));
});

test("macOS allowing ACLs are rejected even when the store still has owner-only modes",
  {skip:process.platform!=="darwin"},t=>{
    const f=fixture(t);
    const grant=(path,rights)=>execFileSync("/bin/chmod",["+a","everyone allow "+rights,path]);
    grant(f.path,"read");
    assert.equal(lstatSync(f.path).mode&0o777,0o600);
    assert.throws(()=>openMonitor(f.directory,deployment),/without allowing ACLs/);
    execFileSync("/bin/chmod",["-N",f.path]);
    grant(f.directory,"list,search");
    assert.equal(lstatSync(f.directory).mode&0o777,0o700);
    assert.throws(()=>openMonitor(f.directory,deployment),/without allowing ACLs/);
    execFileSync("/bin/chmod",["-N",f.directory]);
    grant(f.base,"delete_child");
    assert.throws(()=>openMonitor(f.directory,deployment),/without allowing ACLs/);
  });


test("restart finalizes slow failures before expiring their original diagnostics",t=>{
  const f=fixture(t,epoch+36_000);
  for(const id of [1,2,3]){
    assert.equal(f.store.recordDiagnostic(diagnostic(epoch,id,{durationMs:35_000})),"accepted");
  }
  f.restart();
  f.time=epoch+retentionMs;
  const [alert]=f.capture();
  assert.equal(alert.event,"alert");
  assert.equal(alert.time,epoch+35_000);
  assert.equal(f.inspect("SELECT count(*) AS n FROM monitor_events")[0].n,0);
  f.time=epoch+retentionMs+35_000;
  assert.deepEqual(f.capture(),[]);
});

test("a slow intervening failure prevents false recovery after seven days offline",t=>{
  const f=fixture(t);
  for(const id of [1,2,3])f.store.recordDiagnostic(diagnostic(epoch,id));
  f.time=epoch+36_000;
  assert.equal(f.store.recordVerifiedProbe(healthy(epoch+34_000,4)),"accepted");
  assert.equal(f.store.recordDiagnostic(diagnostic(epoch,5,{durationMs:35_000})),"accepted");
  assert.equal(f.store.recordVerifiedProbe(healthy(epoch+36_000,6)),"accepted");
  f.restart();
  f.time=epoch+retentionMs;
  assert.deepEqual(f.capture(),[]);
  assert.deepEqual({...f.inspect("SELECT last_failure,probe_time FROM monitor_incidents")[0]},
    {last_failure:epoch+35_000,probe_time:epoch+36_000});
});

test("a paused capture releases its read lock and excludes newer transitions across pages",t=>{
  const f=fixture(t);
  const db=new DatabaseSync(f.path);
  try{
    const add=db.prepare("INSERT INTO monitor_capture VALUES(?,?,?,?,?,?,?)");
    for(let i=1;i<=130;i++)add.run(ref(i),"alert","workspace","save",current,epoch,ref(i));
  }finally{db.close()}
  f.time=epoch+reorderMs;
  const other=openMonitor(f.directory,deployment,()=>epoch+reorderMs);
  const stream=f.store.readCapture();
  try{
    assert.equal(stream.next().value.incidentId,ref(1));
    for(const id of [201,202,203]){
      assert.equal(other.recordDiagnostic(diagnostic(epoch+reorderMs,id)),"accepted");
    }
    f.time=epoch+2*reorderMs;
    f.store.advance();
    assert.deepEqual([...stream].map(row=>row.incidentId),Array.from({length:129},(_,i)=>ref(i+2)));
    assert.equal(f.capture().length,131);
  }finally{stream.return();other.close()}
});

test("clock rollback preserves the finalized watermark and rejects future input against current time",t=>{
  const f=fixture(t);
  f.time=epoch+reorderMs+4;
  f.store.advance();
  f.time=epoch-reorderMs;
  assert.equal(f.store.recordDiagnostic(diagnostic(epoch-reorderMs+1,1)),"future");
  assert.equal(f.store.recordVerifiedProbe(healthy(epoch-reorderMs+2,2)),"future");
  assert.equal(f.store.recordDiagnostic(diagnostic(epoch-reorderMs,3)),"late");
  assert.equal(f.inspect("SELECT finalized_through FROM monitor_scope")[0].finalized_through,epoch+4);
  assert.equal(f.inspect("SELECT count(*) AS total FROM monitor_events")[0].total,0);
});

test("a slow 503 retains its original diagnostic and resets recovery at request completion",t=>{
  const f=fixture(t);
  for(const id of [1,2,3])assert.equal(f.store.recordDiagnostic(diagnostic(epoch,id)),"accepted");
  f.time=epoch+reorderMs;
  const [alert]=f.capture();
  const start=epoch+reorderMs+1,completed=start+35_000;
  f.time=start+25_000;
  assert.equal(f.store.recordVerifiedProbe(healthy(start+25_000,4)),"accepted");
  f.time=completed;
  assert.equal(f.store.recordDiagnostic(diagnostic(start,5,{durationMs:35_000})),"accepted");
  const [stored]=f.inspect("SELECT time,completed,duration_ms FROM monitor_events WHERE reference='"+ref(5)+"'");
  assert.deepEqual({...stored},{time:start,completed,duration_ms:35_000});
  assert.equal(f.store.recordDiagnostic(diagnostic(start,5,{durationMs:35_000})),"duplicate");
  f.time=completed+1;
  assert.equal(f.store.recordVerifiedProbe(healthy(completed+1,6)),"accepted");
  f.time=completed+1+reorderMs;
  assert.deepEqual(f.capture(),[alert]);
  f.time=completed+2+reorderMs;
  assert.equal(f.store.recordVerifiedProbe(healthy(completed+2,7)),"late");
  assert.equal(f.store.recordVerifiedProbe(healthy(completed+3,7)),"accepted");
  f.time=completed+3+reorderMs;
  assert.equal(f.capture().at(-1).time,completed+3);
  assert.equal(f.capture().at(-1).event,"recovered");
  f.time=start+retentionMs;
  f.store.advance();
  assert.equal(f.inspect("SELECT count(*) AS total FROM monitor_events WHERE reference='"+ref(5)+"'")[0].total,0);
});

test("rehearsal receipts use private storage, concurrent claims and independent idle expiry",async t=>{
  const f=fixture(t);
  for(const id of [1,2,3])f.store.recordDiagnostic(diagnostic(epoch,id));
  f.time=epoch+reorderMs;
  const both=await Promise.all([f.store.rehearse(),f.store.rehearse()]);
  assert.equal(both[0].alerts+both[1].alerts,1);
  const path=join(f.directory,"rehearsal.sqlite");
  assert.equal(lstatSync(path).mode&0o777,0o600);
  chmodSync(path,0o644);
  try{await assert.rejects(f.store.rehearse(),/private/)}
  finally{chmodSync(path,0o600)}
  f.time=epoch+retentionMs;
  await f.store.maintainRehearsal();
  const receipts=new DatabaseSync(path);
  try{assert.equal(receipts.prepare("SELECT count(*) AS n FROM delivery_receipts").get().n,0)}
  finally{receipts.close()}
  assert.equal(f.capture().length,0);
});

test("a staging batch rolls back all four failures if the first probe cannot be saved",t=>{
  const f=fixture(t,epoch+10);
  const rows=[1,2,3,4].map(id=>diagnostic(epoch+id,id));
  rows.push(healthy(epoch+5,5),healthy(epoch+6,6));
  const db=new DatabaseSync(f.path);
  try{
    db.exec(`CREATE TRIGGER fail_probe BEFORE INSERT ON monitor_events WHEN NEW.event='workspace.probe'
      BEGIN SELECT RAISE(ABORT,'Simulated failure'); END`);
    assert.throws(()=>f.store.recordStagingBatch(rows),/Simulated failure/);
  }finally{db.close()}
  f.restart();
  f.time=epoch+reorderMs+10;
  assert.deepEqual(f.capture(),[]);
  assert.deepEqual(f.inspect("SELECT reference FROM monitor_events"),[]);
});
