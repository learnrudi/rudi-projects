import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {incidentDelivery} from "../incident-delivery.mjs";

const deployment="1".repeat(32),start=2_000_000_000_000,week=7*24*60*60_000;
const privateValue="synthetic-private@example.org";

function pair(service="workspace",route="workspace-api",n=1){
  const reference=n.toString(16).padStart(32,"0");
  const incidentId=createHash("sha256").update([deployment,service,route,reference].join(":")).digest("hex");
  const common={service,route,incidentId};
  return [{...common,event:"alert",release:"a".repeat(20),time:start,reference},
    {...common,event:"recovered",release:"b".repeat(20),time:start+20}];
}

function fixture(t,simulate){
  const directory=mkdtempSync(join(tmpdir(),"delivery-"));
  const file=join(directory,"test.sqlite");
  const handles=[],messages=[];
  let time=start+30;
  t.after(()=>{
    for(const handle of handles)if(handle.isOpen)handle.close();
    rmSync(directory,{recursive:true,force:true});
  });
  const submit=async message=>{
    messages.push(message);
    return simulate?simulate(message):{messageId:privateValue+"-"+messages.length};
  };
  function open(){
    const db=new DatabaseSync(file,{timeout:2000});
    handles.push(db);
    return {db,...incidentDelivery(db,{deployment,submit,clock:()=>time})};
  }
  return {messages,open,file,setTime:value=>time=value};
}

test("four services deliver ordered pairs once across a restart and replay",async t=>{
  const {open,messages}=fixture(t);
  const pairs=[pair(),pair("portal","other"),pair("owner-mcp","mcp"),pair("read-mcp","mcp")];
  const first=open();
  for(const [alert] of pairs)assert.equal(await first.deliver(alert),"accepted");
  first.db.close();
  const second=open();
  for(const [alert,recovery] of pairs){
    assert.equal(await second.deliver(alert),"duplicate");
    assert.equal(await second.deliver(recovery),"accepted");
    assert.equal(await second.deliver(recovery),"duplicate");
  }
  assert.equal(messages.length,8);
  assert.equal(new Set(messages.map(m=>m.key)).size,8);
  assert.match(messages[0].subject,/^\[TEST\].*alert/);
  assert.ok(messages[0].text.includes(pairs[0][0].reference));
  assert.match(messages[4].subject,/recovery/);
  assert.ok(messages[4].text.includes(pairs[0][1].release));
  assert.doesNotMatch(messages[4].text,/reference/);
  const rows=second.db.prepare("SELECT * FROM delivery_receipts").all();
  assert.equal(rows.length,8);
  assert.ok(rows.every(row=>/^[a-f0-9]{64}$/.test(row.receipt)));
  assert.ok(!JSON.stringify([rows,messages]).includes(privateValue));
});

test("a second connection sees the claim while the first awaits acknowledgment",async t=>{
  const pending=Promise.withResolvers();
  const {open,messages}=fixture(t,()=>pending.promise);
  const [alert,recovery]=pair();
  const a=open(),b=open();
  const sending=a.deliver(alert);
  assert.equal(await b.deliver(alert),"review");
  assert.equal(await b.deliver(recovery),"held");
  assert.equal(messages.length,1);
  pending.resolve({messageId:"one"});
  assert.equal(await sending,"accepted");
  assert.equal(await b.deliver(alert),"duplicate");
});

test("uncertain provider results survive a restart without replay or recovery",async t=>{
  for(const simulate of [()=>{throw Error(privateValue)},()=>null,()=>({messageId:" "}),()=>({messageId:"x\ny"})]){
    const {open,messages}=fixture(t,simulate);
    const [alert,recovery]=pair();
    const first=open();
    assert.equal(await first.deliver(alert),"review");
    first.db.close();
    const next=open();
    assert.equal(await next.deliver(alert),"review");
    assert.equal(await next.deliver(recovery),"held");
    assert.equal(messages.length,1);
  }
});

test("receipt write failure leaves a durable claim, distinct from a failed claim",async t=>{
  const {open,messages}=fixture(t);
  const [alert,recovery]=pair();
  const {db,deliver}=open();
  db.exec("CREATE TRIGGER bad_claim BEFORE INSERT ON delivery_receipts BEGIN SELECT RAISE(ABORT,'blocked'); END");
  await assert.rejects(deliver(alert),/blocked/);
  assert.equal(messages.length,0);
  db.exec("DROP TRIGGER bad_claim; CREATE TRIGGER bad_ack BEFORE UPDATE ON delivery_receipts BEGIN SELECT RAISE(ABORT,'lost'); END");
  assert.equal(await deliver(alert),"review");
  db.close();
  const second=open();
  assert.equal(await second.deliver(alert),"review");
  assert.equal(await second.deliver(recovery),"held");
  assert.equal(messages.length,1);
});

test("receipt reuse does not acknowledge a different incident",async t=>{
  const {open}=fixture(t,()=>({messageId:"same"}));
  const {deliver}=open();
  assert.equal(await deliver(pair()[0]),"accepted");
  const [alert,recovery]=pair("portal","other");
  assert.equal(await deliver(alert),"review");
  assert.equal(await deliver(recovery),"held");
});

test("reject wrong deployments, unknown fields and out-of-order or mismatched recovery",async t=>{
  const {open,messages}=fixture(t);
  const {db,deliver}=open();
  assert.throws(()=>incidentDelivery(db,{deployment:"2".repeat(32),submit:async()=>{}}),/mismatch/);
  const [alert,recovery]=pair();
  for(const edit of [{to:privateValue},{service:"portal"},{release:privateValue},{route:"other"},
    {reference:"9".repeat(32)},{time:null},{event:"probe"},{incidentId:"c".repeat(64)}]){
    assert.equal(await deliver({...alert,...edit}),"invalid");
  }
  assert.equal(await deliver(recovery),"held");
  assert.equal(await deliver({...alert,time:start+31}),"outside-window");
  assert.equal(messages.length,0);
  assert.equal(await deliver(alert),"accepted");
  for(const edit of [{route:"save"},{service:"portal"},{time:start}]){
    assert.equal(await deliver({...recovery,...edit}),"held");
  }
  assert.equal(await deliver({...recovery,reference:alert.reference}),"invalid");
  assert.equal(messages.length,1);
});

test("maintenance expires receipts after seven days and clock rollback cannot replay them",async t=>{
  const {open,messages,setTime}=fixture(t);
  const first=open();
  const [alert,recovery]=pair();
  assert.equal(await first.deliver(alert),"accepted");
  setTime(start+week-1);
  assert.equal(await first.deliver(alert),"duplicate");
  setTime(start+week);
  first.maintain();
  first.db.close();
  const next=open();
  assert.equal(next.db.prepare("SELECT count(*) AS n FROM delivery_receipts").get().n,0);
  assert.equal(await next.deliver(recovery),"held");
  setTime(start+100);
  assert.equal(await next.deliver(alert),"outside-window");
  assert.equal(messages.length,1);
});

test("an abrupt exit inside submission leaves a committed claim for the next process",async t=>{
  const {open,file,messages}=fixture(t);
  const [alert,recovery]=pair();
  const child=`
    import {DatabaseSync} from "node:sqlite";
    import {incidentDelivery} from "${new URL("../incident-delivery.mjs",import.meta.url).href}";
    const db=new DatabaseSync(process.argv[1]);
    const delivery=incidentDelivery(db,{deployment:process.argv[2],clock:()=>${start+30},
      submit:()=>process.exit(27)});
    await delivery.deliver(JSON.parse(process.argv[3]));
  `;
  const result=spawnSync(process.execPath,["--input-type=module","-e",child,file,deployment,JSON.stringify(alert)],
    {timeout:10_000});
  assert.equal(result.status,27);
  const after=open();
  assert.equal(await after.deliver(alert),"review");
  assert.equal(await after.deliver(recovery),"held");
  assert.equal(messages.length,0);
});

test("a late acknowledgment cannot confirm a replacement after the original claim expires",async t=>{
  const pending=Promise.withResolvers();
  const {open,setTime}=fixture(t,()=>pending.promise);
  const [alert]=pair();
  const first=open();
  const late=first.deliver(alert);
  setTime(start+week);
  const second=open();
  second.maintain();
  const replacement=incidentDelivery(second.db,{deployment,submit:()=>null,clock:()=>start+week});
  const next={...alert,time:start+week};
  assert.equal(await replacement.deliver(next),"review");
  pending.resolve({messageId:"old"});
  assert.equal(await late,"review");
  assert.equal(await second.deliver(next),"review");
});
