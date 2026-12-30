import {incidentDelivery} from "./incident-delivery.mjs";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {closeSync,lstatSync,mkdirSync,openSync} from "node:fs";
import {dirname,isAbsolute,join,normalize as normalizePath} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {failure,normalize,opaqueHex,probe,reorderMs,retentionMs,windowMs} from "./monitor-events.mjs";

const schema=`
  CREATE TABLE IF NOT EXISTS monitor_scope(
    id INTEGER PRIMARY KEY CHECK(id=1), deployment TEXT NOT NULL,
    format INTEGER NOT NULL, finalized_through INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS monitor_events(
    event TEXT NOT NULL, reference TEXT NOT NULL, service TEXT NOT NULL,
    route TEXT NOT NULL, release TEXT NOT NULL, time INTEGER NOT NULL,
    completed INTEGER NOT NULL, status INTEGER NOT NULL, kind TEXT, duration_ms INTEGER,
    PRIMARY KEY(event,reference)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS monitor_event_order ON monitor_events(completed,event,reference);
  CREATE INDEX IF NOT EXISTS monitor_event_expiry ON monitor_events(time);
  CREATE INDEX IF NOT EXISTS monitor_failure_window ON monitor_events(service,route,completed,reference)
    WHERE event='workspace.failure' AND status>=500;
  CREATE TABLE IF NOT EXISTS monitor_incidents(
    service TEXT NOT NULL, route TEXT NOT NULL, id TEXT NOT NULL, last_failure INTEGER,
    probe_release TEXT, probe_time INTEGER, PRIMARY KEY(service,route)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS monitor_capture(
    incident_id TEXT NOT NULL, event TEXT NOT NULL, service TEXT NOT NULL,
    route TEXT NOT NULL, release TEXT NOT NULL, time INTEGER NOT NULL, reference TEXT,
    PRIMARY KEY(incident_id,event)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS monitor_capture_order ON monitor_capture(time,event,incident_id);
  CREATE INDEX IF NOT EXISTS monitor_recovery ON monitor_capture(service,route,time) WHERE event='recovered';
`;

function privatePath(path,check,mode){
  const stat=lstatSync(path);
  if(!check(stat)||stat.uid!==process.getuid()||(stat.mode&0o7777)!==mode){
    throw Error("Monitoring storage must be private and owned by the current user.");
  }
}

function rejectAllowingAcl(paths){
  if(process.platform!=="darwin")return;
  const listing=execFileSync("/bin/ls",["-blde",...paths],{
    encoding:"utf8",env:{LC_ALL:"C"},stdio:["ignore","pipe","ignore"],
  });
  if(/^\s*\d+: .*\ballow\s/m.test(listing))throw Error("Monitoring storage requires a path without allowing ACLs.");
}

function privateAncestors(directory){
  if(typeof directory!=="string"||!isAbsolute(directory)||normalizePath(directory)!==directory||
     directory.endsWith("/")||/[\x00-\x1f\x7f]/.test(directory)){
    throw Error("Use a canonical absolute monitoring directory.");
  }
  const parents=[];
  for(let path=dirname(directory);;path=dirname(path)){
    parents.unshift(path);
    if(path==="/")break;
  }
  // Check from root down so lstat never traverses an unchecked component.
  for(const path of parents){
    const stat=lstatSync(path);
    const trustedOwner=stat.uid===0||stat.uid===process.getuid();
    const replaceable=(stat.mode&0o022)!==0&&(stat.mode&0o1000)===0;
    if(!stat.isDirectory()||!trustedOwner||replaceable){
      throw Error("Monitoring storage requires trusted directories without symlinks.");
    }
  }
  rejectAllowingAcl(parents);
}

function privateDatabase(directory,name="monitor.sqlite"){
  privateAncestors(directory);
  try{mkdirSync(directory,{mode:0o700})}catch(error){if(error.code!=="EEXIST")throw error}
  privatePath(directory,stat=>stat.isDirectory(),0o700);
  rejectAllowingAcl([directory]);
  const path=join(directory,name);
  try{closeSync(openSync(path,"wx",0o600))}catch(error){if(error.code!=="EEXIST")throw error}
  privatePath(path,stat=>stat.isFile()&&stat.nlink===1,0o600);
  rejectAllowingAcl([path]);
  return new DatabaseSync(path,{timeout:5_000});
}

function atomic(db,operation){
  db.exec("BEGIN IMMEDIATE");
  try{
    const result=operation();
    db.exec("COMMIT");
    return result;
  }catch(error){
    if(db.isTransaction)db.exec("ROLLBACK");
    throw error;
  }
}

function setup(db,deployment){
  db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY");
  atomic(db,()=>{
    db.exec(schema);
    db.prepare("INSERT OR IGNORE INTO monitor_scope VALUES(1,?,2,-1)").run(deployment);
    const scope=db.prepare("SELECT deployment,format FROM monitor_scope WHERE id=1").get();
    if(scope.deployment!==deployment||scope.format!==2)throw Error("Monitoring store scope or format mismatch.");
  });
}

function queries(db){
  const sql={
    finalized:"SELECT finalized_through AS time FROM monitor_scope WHERE id=1",
    finalize:"UPDATE monitor_scope SET finalized_through=? WHERE id=1",
    storeEvent:`INSERT INTO monitor_events(event,reference,service,route,release,time,completed,status,kind,duration_ms)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event,reference) DO NOTHING`,
    pending:`SELECT event,reference,service,route,release,completed AS time,status FROM monitor_events
      WHERE completed>? AND completed<=? ORDER BY completed,event,reference`,
    active:"SELECT id,last_failure,probe_release,probe_time FROM monitor_incidents WHERE service=? AND route=?",
    addIncident:"INSERT INTO monitor_incidents(service,route,id,last_failure) VALUES(?,?,?,?)",
    failAgain:`UPDATE monitor_incidents SET last_failure=?,probe_release=NULL,probe_time=NULL
      WHERE service=? AND route=?`,
    saveProbe:"UPDATE monitor_incidents SET probe_release=?,probe_time=? WHERE service=? AND route=?",
    closeIncident:"DELETE FROM monitor_incidents WHERE service=? AND route=?",
    lastRecovery:`SELECT MAX(time) AS time FROM monitor_capture
      WHERE service=? AND route=? AND event='recovered'`,
    countFailures:`SELECT COUNT(*) AS count FROM (
      SELECT 1 FROM monitor_events WHERE service=? AND route=? AND event='workspace.failure' AND status>=500
      AND completed>? AND completed<=? AND (completed<? OR reference<=?) LIMIT 3
    )`,
    capture:"INSERT INTO monitor_capture VALUES(?,?,?,?,?,?,?)",
    captures:`SELECT incident_id AS incidentId,event,service,route,release,time,reference FROM monitor_capture
      WHERE time<=? AND (time,event,incident_id)>(?,?,?) ORDER BY time,event,incident_id LIMIT 128`,
    pruneEvents:"DELETE FROM monitor_events WHERE time<=?",
    pruneCapture:"DELETE FROM monitor_capture WHERE time<=?",
    pruneFailure:"UPDATE monitor_incidents SET last_failure=NULL WHERE last_failure<=?",
    pruneProbe:"UPDATE monitor_incidents SET probe_release=NULL,probe_time=NULL WHERE probe_time<=?",
  };
  return Object.fromEntries(Object.entries(sql).map(([name,statement])=>[name,db.prepare(statement)]));
}

function fail(q,deployment,{service,route,release,time,reference},active){
  if(active){
    q.failAgain.run(time,service,route);
    return;
  }
  const since=Math.max(time-windowMs,q.lastRecovery.get(service,route).time??-1);
  if(q.countFailures.get(service,route,since,time,time,reference).count<3)return;
  const id=createHash("sha256").update([deployment,service,route,reference].join(":")).digest("hex");
  q.addIncident.run(service,route,id,time);
  q.capture.run(id,"alert",service,route,release,time,reference);
}

function recover(q,{service,route,release,time},active){
  if(!active||time<=(active.last_failure??-1))return;
  if(active.probe_time===null||active.probe_release!==release||time-active.probe_time>windowMs){
    q.saveProbe.run(release,time,service,route);
    return;
  }
  if(time<=active.probe_time)return;
  q.capture.run(active.id,"recovered",service,route,release,time,null);
  q.closeIncident.run(service,route);
}

function advance(q,deployment,now){
  if(!Number.isSafeInteger(now)||now<reorderMs)throw Error("Invalid monitoring clock.");
  const last=q.finalized.get().time;
  const cutoff=Math.max(last,now-reorderMs);
  const expiry=cutoff+reorderMs-retentionMs;
  // A slow failure can have expired by start time but still separate two
  // retained probes. Settle all pending transitions before expiring evidence.
  for(const event of q.pending.iterate(last,cutoff)){
    if(event.event===failure&&event.status<500)continue;
    const active=q.active.get(event.service,event.route);
    if(event.event===failure)fail(q,deployment,event,active);
    else recover(q,event,active);
  }
  q.pruneEvents.run(expiry);
  q.pruneCapture.run(expiry);
  q.pruneFailure.run(expiry);
  q.pruneProbe.run(expiry);
  q.finalize.run(cutoff);
  return cutoff;
}

function observer(db,q,deployment,clock){
  const sync=(now=clock())=>advance(q,deployment,now);
  function insert(row,now,cutoff){
    if(row.completed>now)return "future";
    if(row.completed<=cutoff)return "late";
    const {event,service,route,release,time,completed,status,reference,kind,durationMs}=row;
    const inserted=q.storeEvent.run(event,reference,service,route,release,time,completed,status,kind,durationMs);
    return inserted.changes?"accepted":"duplicate";
  }
  const record=(input,source)=>{
    const row=normalize(input,source);
    if(!row)return "invalid";
    return atomic(db,()=>{
      const now=clock();
      return insert(row,now,sync(now));
    });
  };
  return {
    // A signed drill is one indivisible observation. Never leave a partial
    // outage if the process stops between the four failures and two probes.
    recordStagingBatch(rows){
      if(!Array.isArray(rows)||rows.length!==6)throw Error("Invalid drill batch.");
      atomic(db,()=>{
        const now=clock(),cutoff=sync(now);
        for(const [index,input] of rows.entries()){
          const row=normalize(input,index<4?failure:probe);
          if(!row||insert(row,now,cutoff)!=="accepted")throw Error("Hold staging batch.");
        }
      });
    },
    recordDiagnostic:input=>record(input,failure),
    recordVerifiedProbe:input=>record(input,probe),
    advance:()=>atomic(db,sync),
    *readCapture(){
      // No live SQLite cursor across a slow stdout write. Later transitions
      // are above this watermark and belong to the next capture.
      const through=atomic(db,sync);
      let after=[-1,"",""];
      for(;;){
        const rows=q.captures.all(through,...after);
        if(!rows.length)return;
        for(const {reference,...capture} of rows){
          after=[capture.time,capture.event,capture.incidentId];
          yield reference===null?capture:{...capture,reference};
        }
      }
    },
    close:()=>db.close(),
  };
}

export function openMonitor(directory,deployment,clock=Date.now){
  if(!opaqueHex(deployment,32))throw Error("Use the assigned opaque deployment ID.");
  const db=privateDatabase(directory);
  try{
    setup(db,deployment);
    const store=observer(db,queries(db),deployment,clock);
    return {...store,
      rehearse:()=>rehearse(directory,deployment,clock,store.readCapture()),
      maintainRehearsal(){
        if(lstatSync(join(directory,"rehearsal.sqlite"),{throwIfNoEntry:false}))
          return rehearse(directory,deployment,clock,[]);
      },
    };
  }catch(error){
    db.close();
    throw error;
  }
}

// Only synthetic acknowledgments can enter this separate rehearsal ledger.
// No input record, option or environment variable selects a provider.
async function rehearse(directory,deployment,clock,captures){
  const db=privateDatabase(directory,"rehearsal.sqlite");
  try{
    const counts={alerts:0,recoveries:0,duplicates:0,held:0};
    const receipts=incidentDelivery(db,{deployment,clock,
      submit:async message=>({messageId:"simulated-"+message.key})});
    receipts.maintain();
    for(const capture of captures){
      const result=await receipts.deliver(capture);
      if(result==="duplicate")counts.duplicates++;
      else if(result!=="accepted")counts.held++;
      else if(capture.event==="alert")counts.alerts++;
      else counts.recoveries++;
    }
    return counts;
  }finally{db.close()}
}
