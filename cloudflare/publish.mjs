import {appView,monitorBuild,monitorPlan,webConfig,webVersion} from "./monitored-release.mjs";
import {pendingMonitor,requireProduction} from "./production-approval.mjs";
import {isDeepStrictEqual as same} from "node:util";
import {readFileSync} from "node:fs";
import {checkpoint,pilot} from "./account.mjs";
import {guestAccess} from "./guest-access.mjs";
import {registeredSender,workspaceFrom,verifySender} from "./invite-sender.mjs";
import {verifyFileDomain} from "./file-domain.mjs";
import {workerBundle} from "./bundle.mjs";
import {clientAccess,signature} from "./client-access.mjs";
import {checkWorker,metadata,verifyGate} from "./deploy.mjs";
import {exclusive,journal,registeredClients} from "./journal.mjs";
import {deployedWorker,ensureStorage,initialize,inspect,query} from "./provision.mjs";
import {accessSnapshot,checkSnapshot} from "./release-access.mjs";
import {pendingD1Versions} from "./schema-upgrades.mjs";
import {verifyD1History} from "./relationships-inventory.mjs";
import {promote,requireVersion,stageVersion} from "./release-version.mjs";
import {registeredTarget} from "./request.mjs";
import {checksum} from "./storage.mjs";
import {verifyPilot} from "./verify.mjs";
import {probeWorkspaceHost,verifyPrivateWorkspaceHost} from "./workspace-domain.mjs";
import {profileStatus} from "./profile-schema.mjs";
import {migrateWorkspace,probe,workspaceAccess} from "./workspace-deploy.mjs";
import {verifySchedule} from "./activity-operator.mjs";
import {releaseInventory} from "./portal-store.mjs";
import {loadReviewed} from "./reviewed-build.mjs";
import {prepareReviewed,applyReviewed} from "./reviewed-release.mjs";

function readRecord(client,store,anchor){
  const data=store.read();
  const state=data?.resources;
  const rudi=client===pilot.client;
  const projects=data?.projects;
  if(!state?.configured||!state.domain||!state.app||!state.policy||!state.workerTag||!state.db||
     !state.bucketCreated||!state.build||state.pendingAdmission||!Array.isArray(projects)||
     projects.some(p=>!p.live||!p.seeded||!/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(p.slug)))
    throw Error("Incomplete or pending launch record for "+client);
  if(rudi){
    if(!state.workspaceActive||!state.workspaceApp||!state.workspacePolicy||!same(state,anchor.state))
      throw Error("RUDI workspace receipts disagree");
  }else if(!state.schema||!state.admission||!projects.length||state.workspaceActive)
    throw Error("Expected a standard client deployment for "+client);
  const registration=data.sharedAccess;
  if(state.inviteFrom!==undefined&&(!rudi||!registration||!registeredSender(state.inviteFrom)))
    throw Error("Unexpected invitation sender registration");
  if((registration&&!rudi)||(state.sharedApp&&state.sharedApp!==registration?.app))
    throw Error("Unexpected change to guest registration");
  const target=rudi?pilot:registeredTarget(client,projects[0].slug,state);
  function save(changes,previous,previousConfig){
    if(!same(store.read(),data))throw Error("Launch receipt changed during release");
    if(previous)data.previousEditor={version:previous,workerTag:state.workerTag,
      ...(changes.webMonitor!==undefined?{build:state.build,config:previousConfig,webMonitor:state.webMonitor??null}:{})};
    if(registration)changes.sharedApp=registration.app;
    if(rudi&&changes.releaseVersion&&(state.webOwner||state.releasedAlternate))
      changes.releasedAlternate=state.webOwner?.alternate??null;
    if(rudi)anchor.save(changes);
    Object.assign(state,changes);
    store.write(data);
  }
  const slugs=projects.map(p=>p.slug);
  if(rudi)slugs.push(pilot.slug);
  return {target,state,save,slugs,registration,root:"/workers/scripts/"+target.worker};
}

// All policy and storage checks during a release are read-only. No implicit
// enrollments, policy changes, project seeding or replacement of bindings.
async function configuration(entry,workerTag,promoted=false){
  const {target,operator,state,issuer,request}=entry;
  const {api}=operator;
  const read=(path,options)=>{
    if(options?.method)throw Error("Unexpected configuration write");
    return api(path);
  };
  const connection={...operator,target,api:read};
  const receipt={state:{...state,workerTag},save(){throw Error("Unexpected provisioning")}};
  if(entry.registration)receipt.state.sharedApp=entry.registration.app;
  const zone=await inspect(connection,receipt);
  await ensureStorage(connection,receipt);
  let access,workspace,schedule;
  if(target.client===pilot.client){
    ({access}=await entry.verify(operator));
    const settings=await workspaceAccess(connection,receipt,false);
    workspace={...settings,TASK_MANAGER:"1"};
    schedule=await verifySchedule(api);
    await probe(access.issuer,request);
    if(settings.workspaceHost&&!entry.pendingHost)await probeWorkspaceHost(access.issuer,settings.WORKSPACE_AUD,request);
    await verifyPrivateWorkspaceHost(read,zone.id,state.workspaceApp,access.issuer,settings,request,entry.pendingPrivateHost);
    const run=(sql,params)=>query(api,state.db,sql,params);
    const [table]=await run("SELECT name FROM sqlite_master WHERE type='table' AND name='library_delivery'");
    if(table){
      const [delivery]=await run("SELECT domain_id FROM library_delivery WHERE singleton=1");
      if(delivery)await verifyFileDomain(api,zone.id,delivery.domain_id,request);
    }
  }else access=await clientAccess(connection,receipt,[],issuer,false);
  const original=workspace;
  if(entry.registration)workspace={...workspace,SHARED_AUD:await guestAccess(read,entry.registration,access.issuer,request)};
  // The previous version may already have guest sign-in but no sender yet.
  // Verify both sides of a first promotion, including an automatic rollback.
  let previousWorkspace=entry.registration&&!state.sharedApp?original:workspace;
  if(entry.enableInvites||state.inviteFrom){
    if(!entry.registration||target.client!==pilot.client)throw Error("Invitation mail requires base guest sign-in");
    await verifySender(read,zone.id);
    // Keep the recorded sender in the recovery version until the new version is verified.
    if(state.inviteFrom)previousWorkspace={...previousWorkspace,INVITE_FROM:state.inviteFrom};
    workspace={...workspace,INVITE_FROM:entry.enableInvites?workspaceFrom:state.inviteFrom};
  }
  // The previous version stays pinned to its own identity during staging and recovery.
  if(target.client===pilot.client){
    if(state.webOwner)workspace={...workspace,WEB_OWNER_ALTERNATE:state.webOwner.alternate};
    if(state.releasedAlternate)previousWorkspace={...previousWorkspace,WEB_OWNER_ALTERNATE:state.releasedAlternate};
  }
  const plain=metadata(state.db,access,target,workspace);
  const config=webConfig(plain,entry.producer);
  const active=promoted?workspace:previousWorkspace;
  const live=await deployedWorker(read,target);
  if(live.tag!==workerTag||!promoted&&state.releaseVersion&&state.releaseVersion!==live.id)
    throw Error("Recorded Worker version changed");
  const monitored=promoted?!!entry.producer:!!state.webMonitor;
  const previousConfig=webConfig(metadata(state.db,access,target,active),monitored);
  await checkWorker(connection,receipt.state,access,active,appView(live,previousConfig));
  await verifyGate(target,access,request);
  return {config,plain,schedule,zoneId:zone.id,previous:live.id,previousConfig};
}

async function prepareEntry(entry,source){
  const {operator,target,state}=entry;
  entry={...entry,...await monitorPlan(entry,source)};
  const {config,plain,schedule,zoneId,previousConfig,previous}=await configuration(entry,state.workerTag);
  const build=await checksum(new TextEncoder().encode(JSON.stringify(config)+source+(entry.producer??"")));
  const run=(sql,params)=>query(operator.api,state.db,sql,params);
  const files=target.client===pilot.client?["schema","workspace","activity","manager","profile"]:["schema"];
  const baseSchema=signature(files.map(file=>readFileSync(new URL("./"+file+".sql",import.meta.url),"utf8")));
  const requireSchema=!!state.releaseVersion||!!state.tabDefaults||build===state.build;
  const before=await accessSnapshot(run,target,operator.email,{requireSchema,reference:true});
  verifyD1History(state,before.ledger);
  const schema=before.ledger?signature([baseSchema,before.ledger]):baseSchema;
  if(!same(entry.slugs.sort(),before.slugs))throw Error("Registered projects differ from the database for "+target.worker);
  const profiles=target.client===pilot.client?await profileStatus(run):undefined;
  if(profiles)console.log(target.worker,"workspace_profiles",profiles);
  const monitor=monitorBuild(entry,plain,source,schema,profiles);
  const change=build!==state.build||state.releaseSchema!==schema||profiles==="missing";
  console.log(target.worker,before.projects,"plans",change?"update":"current");
  const save=(changes,prior)=>entry.save({...changes,...monitor,
    ...(before.ledger&&changes.releaseVersion?{releaseD1:before.ledger}:{})},prior,previousConfig);
  return {...entry,save,profiles,run,before,config,previousConfig,schedule,zoneId,previous,build,requireSchema,schema,change};
}

// File delivery is an explicit, separate operation. Reuse the same read-only
// verification as a release, including every enrolled workspace binding.
export async function currentBase(operator,{pendingHost=false,pendingPrivateHost=false}={}){
  const anchor=await checkpoint(operator,false);
  const record=readRecord(pilot.client,journal(pilot.client),anchor);
  const entry=await prepareEntry({...record,operator,pendingHost,pendingPrivateHost,verify:verifyPilot,request:fetch},await workerBundle());
  if(entry.change||entry.previous!==record.state.releaseVersion)
    throw Error("Publish this exact base release before changing the domain or file sharing settings");
  return {run:entry.run,zoneId:entry.zoneId};
}

async function verifyEntry(entry,tag,requireSchema=true,promoted=false){
  const {config,schedule}=await configuration(entry,tag,promoted);
  if(!same(config,entry.config)||schedule!==entry.schedule)throw Error("Access or Worker configuration changed");
  await checkSnapshot(entry,requireSchema);
}

async function applyEntry(entry,source){
  const {state,previous,run,build,schema}=entry;
  await requireVersion(entry,previous);
  await verifyEntry(entry,state.workerTag,entry.requireSchema);
  if(!entry.change)return;
  const upload=webVersion(entry,source);
  const version=build===state.build?null:await stageVersion(upload,source);
  await requireVersion(entry,previous);
  if(!entry.transition)await initialize(run);
  if(!entry.transition&&entry.target.client===pilot.client){
    if(await profileStatus(run)!==entry.profiles)throw Error("Workspace profile schema changed");
    await migrateWorkspace(run);
    if(await profileStatus(run)!=="current")throw Error("Missing workspace profiles");
  }
  await verifyEntry(entry,state.workerTag);
  if(version){
    await promote(upload,source,version,tag=>verifyEntry(entry,tag,true,true));
    if(entry.producer)console.log("Verify the collector pin for Workspace version",version);
  }else{
    await requireVersion(entry,previous);
    entry.save({releaseSchema:schema,releaseVersion:previous});
  }
}

async function verifyRegistry(api,clients,reviewed,store){
  const targets=[...clients.map(client=>registeredTarget(client,undefined,store(client).read()?.resources)),...reviewed.map(site=>site.target)];
  const expected=new Set(targets.map(target=>target.host));
  if(expected.size!==targets.length||new Set(targets.map(target=>target.worker)).size!==targets.length)
    throw Error("Duplicate deployment in release registry");
  const domains=await api("/workers/domains");
  for(const {hostname,service} of domains){
    const short=hostname.endsWith("."+pilot.zone)&&service===hostname.split(".")[0]+"-workspace";
    if((short||hostname.endsWith("-projects."+pilot.zone))&&!expected.has(hostname))
      throw Error("Unregistered Projects domain. Reconcile the launch inventory before publishing.");
  }
}

export async function rollout(operator,{apply=false,clients,store,anchor,verify,request=fetch,source,reviewed=[],baseOnly=false,enableInvites=false,approve=requireProduction,monitorRequest}){
  if(monitorRequest!==undefined&&(!baseOnly||enableInvites))throw Error("Monitoring requires a separate base release");
  if(enableInvites&&!baseOnly)throw Error("Enable invitation email only during a base release");
  if(clients[0]!==pilot.client||new Set(clients).size!==clients.length)throw Error("Expected RUDI first and unique deployments");
  const {access}=await verify(operator);
  await verifyRegistry(operator.api,clients,reviewed,store);
  const entries=[];
  for(const client of baseOnly?[pilot.client]:clients){
    const record=readRecord(client,store(client),anchor);
    const entry={...record,operator,verify,request,issuer:access.issuer,enableInvites,monitorRequest};
    if(enableInvites)entry.save=(patch,...args)=>record.save({...patch,inviteFrom:workspaceFrom},...args);
    entries.push(await prepareEntry(entry,source));
  }
  if(!baseOnly)for(const site of reviewed)entries.push(await prepareReviewed(operator,site,access.issuer,request));
  // No automatic database upgrades on a release or its read-only preview.
  const versions=await pendingD1Versions();
  for(const {target,before} of entries){
    const installed=before?.ledger?.version??0;
    const pending=versions.slice(installed).map(step=>step.id);
    console.log(target.worker,"D1 version",installed,"pending",pending.join(",")||"none");
  }
  if(apply&&entries[0].change)await approve(operator,source,entries[0].monitorApproval);
  const results=[];
  for(const entry of entries){
    const {target,change}=entry;
    if(apply){
      try{
        if(entry.reviewed)await applyReviewed(entry);
        else await applyEntry(entry,source);
      }catch(error){
        throw Error(target.worker+" stopped. "+error.message,{cause:error});
      }
    }
    const status=change?(apply?"published":"planned"):"current";
    const ledger=entry.before?.ledger;
    results.push({worker:target.worker,status,...(ledger?{ledger}:{})});
    console.log(target.worker,status);
  }
  return results;
}

export async function publish(operator,apply=false,{baseOnly=false,enableInvites=false}={}){
  const run=async()=>{
    const anchor=await checkpoint(operator,apply);
    const {standard:clients,portals}=await releaseInventory(registeredClients(),journal);
    const source=await workerBundle();
    const reviewed=baseOnly?portals:[...portals,...loadReviewed(journal(pilot.client).read()?.reviewedRegistry,portals)];
    const monitorRequest=baseOnly&&!enableInvites?pendingMonitor(operator):undefined;
    return rollout(operator,{apply,baseOnly,enableInvites,monitorRequest,clients,store:journal,anchor,verify:verifyPilot,source,reviewed});
  };
  // A launch shares this lock so it cannot slip between enumeration and release.
  return apply?exclusive(".publish",()=>exclusive(pilot.client,run)):run();
}
