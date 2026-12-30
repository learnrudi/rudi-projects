// Operator library only. This file is not imported by a Worker, publisher,
// scheduled job, CLI or MCP route. A remote binding session creates a temporary
// Cloudflare proxy and needs a separate, explicit authorization.
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {pilot} from "./account.mjs";
import {validId} from "./workspace-clients.mjs";
import {openMigrationReceipts} from "./recovery-custody-receipts.mjs";
import {openRudiUpgrade} from "./rudi-upgrade.mjs";

function options(remoteProxyConnectionString,{uuid,bucket}){
  if(!(remoteProxyConnectionString instanceof URL)||
      !["http:","https:"].includes(remoteProxyConnectionString.protocol)||
      !["127.0.0.1","[::1]","localhost"].includes(remoteProxyConnectionString.hostname)||
      !remoteProxyConnectionString.port)throw Error("Missing private binding connection");
  return convertV4MiniflareOptions({
    modules:true,unsafeRegisterWorker:false,logRequests:false,compatibilityDate:"2026-08-01",script:"export default {}",
    d1Databases:{DB:{id:uuid,remoteProxyConnectionString}},
    r2Buckets:{FILES:{id:bucket,remoteProxyConnectionString}}
  });
}

async function mayOpen(provider,scope){
  try{return await provider.authorize(scope)===true}
  catch{return false}
}

export async function bindingSession(target,provider,createRuntime=config=>new Miniflare(config)){
  const {client,organization,account,uuid,bucket,deployment}=target;
  if(client!=="rudi"||organization!=="rudi"||target.worker!==pilot.worker||
      target.database!==pilot.database||bucket!==pilot.bucket||!validId(uuid)||!account||
      !/^[0-9a-f]{64}$/.test(deployment)||provider?.account!==account||
      typeof provider.authorize!=="function"||typeof provider.auth!=="function"||
      typeof provider.startRemoteProxySession!=="function"||
      !await mayOpen(provider,{deployment,account,uuid,bucket}))
    throw Error("Remote binding session not approved");
  let proxy,runtime;
  async function close(){
    let failed=false;
    try{await runtime?.dispose()}catch{failed=true}
    try{await proxy?.dispose()}catch{failed=true}
    if(failed)throw Error("Binding cleanup unverified. Keep the writer hold.");
  }
  try{
    const auth=async()=>{
      const access=await provider.auth();
      if(access?.accountId!==account||!access.apiToken)throw Error("Unverified operator session");
      return access;
    };
    proxy=await provider.startRemoteProxySession({
      DB:{type:"d1",database_id:uuid,remote:true},FILES:{type:"r2_bucket",bucket_name:bucket,remote:true}
    },{auth});
    if(typeof proxy?.dispose!=="function")throw Error("Invalid binding session");
    runtime=createRuntime(options(proxy.remoteProxyConnectionString,target));
    const [DB,FILES]=await Promise.all([runtime.getD1Database("DB"),runtime.getR2Bucket("FILES")]);
    if(typeof DB?.withSession!=="function"||typeof FILES?.get!=="function")throw Error("Missing private bindings");
    return {DB,FILES,close};
  }catch{
    await close();
    throw Error("Could not open the registered binding pair");
  }
}

// Providers come from the trusted release host, never from submitted JSON.
// Preview may open a remote session. It does not perform an upgrade.
export async function supervisedRudiUpgrade({operator,provider,maintenance,custody,receiptRegistration},request){
  const preview=request?.action==="preview";
  if(!preview&&(request?.action!=="apply"||!["proof","approvalId"].every(field=>
    typeof request[field]==="string"&&/^[0-9a-f]{64}$/.test(request[field]))))
    throw Error("Expected a reviewed base upgrade");
  const receipts=await openMigrationReceipts(receiptRegistration);
  return runMigrationSession({operator,provider,maintenance,receipts,custody},request);
}

// Dependency boundary for the isolated rehearsal. The hosted entry point
// always uses the real registration reader and independently pinned storage.
export async function runMigrationSession({provider,...dependencies},request,createRuntime){
  let active;
  try{
    const bindings=async target=>{
      active=await bindingSession(target,provider,createRuntime);
      return active;
    };
    const op=await openRudiUpgrade({...dependencies,bindings});
    if(request.action==="preview")return await op.preview();
    if(request.action==="apply")return await op.apply(request.proof,request.approvalId);
    throw Error("Unknown operation");
  }catch{
    throw Error("Migration held. Check the registration, writer hold, approval and saved evidence.");
  }finally{
    await active?.close();
  }
}
