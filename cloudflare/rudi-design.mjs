import {isDeepStrictEqual as same} from "node:util";
import {checkpoint,pilot} from "./account.mjs";
import {signature} from "./client-access.mjs";
import {checkWorker,release,updatePilotEditor} from "./deploy.mjs";
import {exclusive,journal} from "./journal.mjs";
import {inspect,query} from "./provision.mjs";
import {prepare} from "./request.mjs";
import {verificationInput} from "./rudi-check.mjs";
import {verifyPilot} from "./verify.mjs";

const slug="launch-verification";

export function designChange(operator,saved,record){
  const input=verificationInput(operator);
  const request=prepare(input,operator.email);
  const prior=prepare({...input,accent:"#116c62"},operator.email);
  delete prior.clientName;
  delete prior.plan.tabs;
  if(!record?.live||record.slug!==slug||![signature(request),signature(prior)].includes(record.fingerprint))
    throw Error("Unexpected test launch receipt");
  if(saved.branding&&!same(saved.branding,prior.plan.branding))throw Error("Test branding changed");
  if(saved.tabs&&!same(saved.tabs,request.plan.tabs))throw Error("Test layout changed");
  const next={...saved,tabs:request.plan.tabs};
  delete next.branding;
  return {next,fingerprint:signature(request)};
}

async function refresh(operator,apply){
  const {api,email}=operator;
  const {access}=await verifyPilot(operator);
  const receipt=await checkpoint(operator,apply);
  const {state}=receipt;
  const store=journal(pilot.client);
  const data=store.read();
  if(!data||!same(state,data.resources))throw Error("Unexpected RUDI infrastructure receipt");
  await inspect(operator,receipt);
  await checkWorker(operator,state,access);
  const root="/workers/scripts/"+pilot.worker;
  const current=(await api(root+"/deployments")).deployments?.[0]?.versions;
  if(current?.length!==1||!current[0].version_id)throw Error("Expected one active Worker version");
  const run=(sql,params)=>query(api,state.db,sql,params);
  const original=async()=>(await run("SELECT revision FROM projects WHERE client=? AND slug=? AND active=1",
    [pilot.client,pilot.slug]))[0]?.revision;
  const before=await original();
  const read=async()=>(await run("SELECT document,revision FROM projects WHERE client=? AND slug=? AND active=1",
    [pilot.client,slug]))[0];
  const row=await read();
  const grants=await run("SELECT email,role,enabled FROM members WHERE project=?",[slug]);
  if(!before||!row||!same(grants,[{email,role:"owner",enabled:1}]))throw Error("Unexpected project or owner");
  const saved=JSON.parse(row.document);
  const record=data.projects.find(p=>p.slug===slug);
  const {next,fingerprint}=designChange(operator,saved,record);
  console.log("Confirmed owner, Worker, both receipts and test layout. Preserving all",saved.tasks.length,"test tasks.");
  if(!apply)return;
  const previousTag=state.workerTag;
  await updatePilotEditor(operator,{state,save(changes){
    receipt.save(changes);
    data.resources={...state};
    data.previousEditor={version:current[0].version_id,workerTag:previousTag};
    store.write(data);
  }},access);
  await inspect(operator,receipt);
  const verified=await verifyPilot(operator);
  if(!same(verified.access,access))throw Error("Unexpected Access configuration");
  for(const name of [pilot.slug,slug]){
    await release({...operator,target:{...pilot,slug:name}},{state,save(){}},access);
  }
  if(!same(saved,next)){
    const revision=crypto.randomUUID();
    const [updated]=await run("UPDATE projects SET document=json_set(json_remove(document,'$.branding'),'$.tabs',json(?)),"+
      "revision=?,edited_by=?,edited_at=? WHERE client=? AND slug=? AND active=1 AND revision=? "+
      "AND EXISTS (SELECT 1 FROM members WHERE project=projects.slug AND email=? AND enabled=1 AND role='owner') RETURNING revision",
      [JSON.stringify(next.tabs),revision,"projects-operator",new Date().toISOString(),pilot.client,slug,row.revision,email]);
    if(updated?.revision!==revision)throw Error("The test project changed. Recheck before updating.");
  }
  if(!same(JSON.parse((await read()).document),next)||before!==await original())
    throw Error("Project verification failed");
  record.fingerprint=fingerprint;
  store.write(data);
  console.log("Confirmed original revision, updated test design, all work preserved and sign-in required.");
}

export function refreshDesign(operator,apply=false){
  return exclusive(pilot.client,()=>refresh(operator,apply));
}
