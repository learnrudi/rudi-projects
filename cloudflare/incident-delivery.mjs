// Local rehearsal only. The trusted caller supplies a private, dedicated SQLite
// connection and a simulated submitter. No account, mail binding or schedule.
import {createHash} from "node:crypto";
import {monitorRoute,opaqueHex,retentionMs} from "./monitor-events.mjs";

const fields=["incidentId","event","service","route","release","time"];
const digest=value=>createHash("sha256").update(value).digest("hex");

function capture(input,deployment){
  if(!input||typeof input!=="object"||Array.isArray(input))return;
  const {incidentId,event,service,route,release,time,reference}=input;
  const alert=event==="alert";
  if(!alert&&event!=="recovered")return;
  const allowed=alert?[...fields,"reference"]:fields;
  if(Object.keys(input).length!==allowed.length||!allowed.every(k=>Object.hasOwn(input,k)))return;
  if(!monitorRoute(service,route)||!opaqueHex(incidentId,64)||!opaqueHex(release,20)||
     !Number.isSafeInteger(time)||time<0)return;
  if(alert&&(!opaqueHex(reference,32)||digest([deployment,service,route,reference].join(":"))!==incidentId))return;
  return {incidentId,event,service,route,release,time,reference:alert?reference:null};
}

function message({incidentId,event,service,route,release,reference}){
  const label=event==="alert"?"alert":"recovery";
  const detail=reference?"Three distinct failures. Support reference "+reference:
    "Two verified checks succeeded.";
  return {key:incidentId+":"+event,subject:"[TEST] RUDI Workspace "+label+" · "+service+"/"+route,
    text:[detail,"Build "+release,"Simulated delivery only."].join("\n")};
}

const schema=`
  CREATE TABLE IF NOT EXISTS delivery_scope(
    id INTEGER PRIMARY KEY CHECK(id=1), deployment TEXT NOT NULL, latest INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS delivery_receipts(
    incident TEXT NOT NULL, event TEXT NOT NULL, service TEXT NOT NULL, route TEXT NOT NULL,
    time INTEGER NOT NULL, receipt TEXT UNIQUE, PRIMARY KEY(incident,event)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS delivery_expiry ON delivery_receipts(time);
`;

function transaction(db,operation){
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

function statements(db,deployment){
  if(db.isTransaction)throw Error("Use a dedicated delivery store.");
  db.exec("PRAGMA secure_delete=ON; PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY");
  transaction(db,()=>{
    db.exec(schema);
    db.prepare("INSERT OR IGNORE INTO delivery_scope VALUES(1,?,0)").run(deployment);
    if(db.prepare("SELECT deployment FROM delivery_scope WHERE id=1").get().deployment!==deployment)
      throw Error("Delivery deployment mismatch.");
  });
  return {
    tick:db.prepare("UPDATE delivery_scope SET latest=max(latest,?) WHERE id=1 RETURNING latest"),
    expire:db.prepare("DELETE FROM delivery_receipts WHERE time<=?"),
    find:db.prepare("SELECT * FROM delivery_receipts WHERE incident=? AND event=?"),
    claim:db.prepare("INSERT INTO delivery_receipts VALUES(?,?,?,?,?,NULL)"),
    accept:db.prepare(`UPDATE delivery_receipts SET receipt=? WHERE incident=? AND event=? AND time=? AND receipt IS NULL`),
  };
}

function reserve(q,item,now,expiry){
  const {incidentId,event,service,route,time}=item;
  if(time>now||time<=expiry)return "outside-window";
  const previous=q.find.get(incidentId,event);
  if(previous){
    if(previous.service!==service||previous.route!==route||previous.time!==time)return "invalid";
    return previous.receipt?"duplicate":"review";
  }
  if(event==="recovered"){
    const alert=q.find.get(incidentId,"alert");
    if(!alert?.receipt||alert.service!==service||alert.route!==route||time<=alert.time)return "held";
  }
  q.claim.run(incidentId,event,service,route,time);
  return "claimed";
}

export function incidentDelivery(db,{deployment,submit,clock=Date.now}){
  if(!opaqueHex(deployment,32)||typeof submit!=="function"||typeof clock!=="function")
    throw Error("Missing delivery configuration.");
  const q=statements(db,deployment);
  function prune(){
    const now=clock();
    if(!Number.isSafeInteger(now)||now<0)throw Error("Invalid delivery clock.");
    const expiry=q.tick.get(now).latest-retentionMs;
    q.expire.run(expiry);
    return {now,expiry};
  }
  async function deliver(input){
    const item=capture(input,deployment);
    if(!item)return "invalid";
    const result=transaction(db,()=>{
      const {now,expiry}=prune();
      return reserve(q,item,now,expiry);
    });
    if(result!=="claimed")return result;
    // Commit the unique claim before invoking the provider. An interrupted
    // call or a lost acknowledgment must never cause an automatic replay.
    try{
      const receipt=await submit(message(item));
      const id=receipt?.messageId;
      if(typeof id!=="string"||id.length>512||!id.trim()||/[\x00-\x1f\x7f]/.test(id))return "review";
      const accepted=transaction(db,()=>{
        prune();
        return q.accept.run(digest(id.trim()),item.incidentId,item.event,item.time);
      });
      return accepted.changes===1?"accepted":"review";
    }catch{return "review"}
  }
  return {deliver,maintain:()=>transaction(db,prune)};
}
